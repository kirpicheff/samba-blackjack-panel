package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"gopkg.in/ini.v1"
)

var automationFile = "automation.json"

func loadAutomationSettings() AutomationSettings {
	var s AutomationSettings
	data, err := os.ReadFile(automationFile)
	if err != nil {
		return AutomationSettings{RecycleDays: 14, SnapshotInterval: "none", SnapshotKeep: 10}
	}
	if err := json.Unmarshal(data, &s); err != nil {
		log.Printf("Ошибка разбора %s: %v", automationFile, err)
		return AutomationSettings{RecycleDays: 14, SnapshotInterval: "none", SnapshotKeep: 10}
	}
	return s
}

func getAutomationHandler(w http.ResponseWriter, r *http.Request) {
	s := loadAutomationSettings()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(s)
}

func saveAutomationHandler(w http.ResponseWriter, r *http.Request) {
	var s AutomationSettings
	if err := json.NewDecoder(r.Body).Decode(&s); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		http.Error(w, "Ошибка сериализации настроек", http.StatusInternalServerError)
		return
	}
	if err := os.WriteFile(automationFile, data, 0644); err != nil {
		log.Printf("Ошибка записи %s: %v", automationFile, err)
		http.Error(w, "Ошибка сохранения настроек", http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "automation.save", fmt.Sprintf("recycle_days=%d interval=%s keep=%d", s.RecycleDays, s.SnapshotInterval, s.SnapshotKeep))
	w.WriteHeader(http.StatusOK)
}

func backgroundWorker() {
	// Опрашиваем раз в 5 минут, чтобы точнее соблюдать интервалы и быстрее реагировать на изменения настроек
	ticker := time.NewTicker(5 * time.Minute)
	for range ticker.C {
		settings := loadAutomationSettings()
		if settings.SnapshotInterval != "none" {
			performSnapshots(settings)
		}
		if settings.RecycleDays > 0 {
			performRecycleCleanup(settings.RecycleDays)
		}
	}
}

func shouldCreateSnapshot(snapDir string, interval string) bool {
	if interval == "hourly" {
		// Для часовых снимков проверяем, прошел ли час
		files, _ := os.ReadDir(snapDir)
		if len(files) == 0 {
			return true
		}
		var latest time.Time
		for _, f := range files {
			t, err := time.Parse("@GMT-2006.01.02-15.04.05", f.Name())
			if err == nil && t.After(latest) {
				latest = t
			}
		}
		return time.Now().UTC().Sub(latest) >= 50*time.Minute
	}

	if interval == "daily" || interval == "weekly" {
		files, _ := os.ReadDir(snapDir)
		if len(files) == 0 {
			return true
		}

		var latest time.Time
		for _, f := range files {
			t, err := time.Parse("@GMT-2006.01.02-15.04.05", f.Name())
			if err == nil && t.After(latest) {
				latest = t
			}
		}

		now := time.Now().UTC()
		if interval == "daily" {
			return now.Sub(latest) >= 23*time.Hour
		}
		if interval == "weekly" {
			return now.Sub(latest) >= 6*24*time.Hour+23*time.Hour
		}
	}

	return false
}

func performSnapshots(settings AutomationSettings) {
	path := getSmbConfPath()
	cfg, err := ini.Load(path)
	if err != nil {
		log.Printf("Ошибка чтения %s при создании снимков: %v", path, err)
		return
	}

	for _, section := range cfg.Sections() {
		vfs := section.Key("vfs objects").String()
		if !strings.Contains(vfs, "shadow_copy2") {
			continue
		}

		sharePath := section.Key("path").String()
		if sharePath == "" || runtime.GOOS != "linux" {
			continue
		}

		snapDir := filepath.Join(sharePath, ".snapshots")
		os.MkdirAll(snapDir, 0755)

		// Проверяем, пора ли делать новый снимок согласно интервалу
		if !shouldCreateSnapshot(snapDir, settings.SnapshotInterval) {
			continue
		}

		// Формат GMT для Windows
		timestamp := time.Now().UTC().Format("@GMT-2006.01.02-15.04.05")
		dest := filepath.Join(snapDir, timestamp)

		// Создаем папку снимка
		if err := os.MkdirAll(dest, 0755); err != nil {
			continue
		}

		// Копируем дерево файлов через хардлинки без вызова shell,
		// пропуская папку .snapshots во избежание бесконечной рекурсии
		if err := copyHardlinkTree(sharePath, dest); err != nil {
			log.Printf("Ошибка создания снимка для %s: %v", sharePath, err)
			_ = os.RemoveAll(dest)
			continue
		}

		// Ротация снимков: удаляем все лишние старые копии, пока их количество не придет в норму
		for {
			files, _ := os.ReadDir(snapDir)
			if len(files) <= settings.SnapshotKeep {
				break
			}
			var oldest os.DirEntry
			for _, f := range files {
				// Учитываем только папки снимков в формате @GMT-
				if !strings.HasPrefix(f.Name(), "@GMT-") {
					continue
				}
				if oldest == nil || f.Name() < oldest.Name() {
					oldest = f
				}
			}
			if oldest != nil {
				os.RemoveAll(filepath.Join(snapDir, oldest.Name()))
			} else {
				break
			}
		}
	}
}

func performRecycleCleanup(days int) {
	if runtime.GOOS != "linux" {
		return
	}
	path := getSmbConfPath()
	cfg, err := ini.Load(path)
	if err != nil {
		log.Printf("Ошибка чтения %s при очистке корзин: %v", path, err)
		return
	}

	for _, section := range cfg.Sections() {
		vfs := section.Key("vfs objects").String()
		if !strings.Contains(vfs, "recycle") {
			continue
		}

		sharePath := section.Key("path").String()
		if sharePath == "" {
			continue
		}

		repo := section.Key("recycle:repository").String()
		if repo == "" {
			repo = ".recycle"
		}
		repoBase := strings.Split(repo, "/")[0]
		fullPath := filepath.Join(sharePath, repoBase)

		// Удаляем файлы старше N дней
		if out, err := exec.Command("find", fullPath, "-type", "f", "-mtime", fmt.Sprintf("+%d", days), "-delete").CombinedOutput(); err != nil {
			log.Printf("Ошибка очистки файлов в корзине %s: %v (%s)", fullPath, err, strings.TrimSpace(string(out)))
		}
		// Удаляем пустые папки
		if out, err := exec.Command("find", fullPath, "-type", "d", "-empty", "-delete").CombinedOutput(); err != nil {
			log.Printf("Ошибка очистки пустых папок в корзине %s: %v (%s)", fullPath, err, strings.TrimSpace(string(out)))
		}
	}
}

// copyHardlinkTree рекурсивно создаёт копию директории через жёсткие ссылки, исключая .snapshots
func copyHardlinkTree(srcRoot, dstRoot string) error {
	cleanSrc := filepath.Clean(srcRoot)
	return filepath.WalkDir(cleanSrc, func(currentPath string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(cleanSrc, currentPath)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		// Исключаем служебную папку со снимками
		if d.Name() == ".snapshots" {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		target := filepath.Join(dstRoot, rel)
		info, err := d.Info()
		if err != nil {
			return err
		}
		if d.IsDir() {
			return os.MkdirAll(target, info.Mode().Perm())
		}
		if info.Mode()&os.ModeSymlink != 0 {
			linkDest, err := os.Readlink(currentPath)
			if err != nil {
				return err
			}
			return os.Symlink(linkDest, target)
		}
		return os.Link(currentPath, target)
	})
}
