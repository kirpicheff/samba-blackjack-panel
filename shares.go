package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"gopkg.in/ini.v1"
)

const smbConfPath = "/etc/samba/smb.conf"
const devSmbConfPath = "smb.conf.dev"

func getAllSharePaths() []string {
	path := getSmbConfPath()
	cfg, err := ini.Load(path)
	if err != nil {
		log.Printf("Ошибка чтения %s: %v", path, err)
		return nil
	}
	var paths []string
	for _, section := range cfg.Sections() {
		if p := section.Key("path").String(); p != "" {
			paths = append(paths, p)
		}
	}
	return paths
}

func getShares(w http.ResponseWriter, r *http.Request) {
	path := getSmbConfPath()

	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Не удалось прочитать smb.conf", 500)
		return
	}

	var shares []ShareInfo
	for _, section := range cfg.Sections() {
		name := section.Name()
		if name == "DEFAULT" || name == "global" {
			continue
		}

		share := ShareInfo{
			Name:   name,
			Path:   section.Key("path").String(),
			Params: section.KeysHash(),
		}
		
		vfs := section.Key("vfs objects").String()
		share.IsRecycle = strings.Contains(vfs, "recycle")
		share.IsAudit = strings.Contains(vfs, "full_audit")
		share.AuditOpen = strings.Contains(section.Key("full_audit:success").String(), "open")
		share.IsShadowCopy = strings.Contains(vfs, "shadow_copy2")
		
		shares = append(shares, share)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(shares)
}

func saveShare(w http.ResponseWriter, r *http.Request) {
	var share ShareInfo
	if err := json.NewDecoder(r.Body).Decode(&share); err != nil {
		http.Error(w, "Bad request", 400)
		return
	}

	path := getSmbConfPath()

	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Failed to load smb.conf", 500)
		return
	}

	section := cfg.Section(share.Name)
	section.Key("path").SetValue(share.Path)
	if share.Comment != "" {
		section.Key("comment").SetValue(share.Comment)
	} else {
		section.DeleteKey("comment")
	}

	for k, v := range share.Params {
		if k == "path" || k == "comment" || k == "vfs objects" || strings.Contains(k, "recycle:") || strings.Contains(k, "full_audit:") {
			continue
		}
		if v != "" {
			section.Key(k).SetValue(v)
		} else {
			section.DeleteKey(k)
		}
	}

	vfs := []string{"acl_xattr"}
	if share.IsRecycle {
		vfs = append(vfs, "recycle")
		repo := share.Params["recycle:repository"]
		if repo == "" {
			repo = ".recycle/%U"
			if share.Params["guest ok"] == "yes" { repo = ".recycle/guest" }
		}
		exclude := share.Params["recycle:exclude"]
		if exclude == "" { exclude = "*.tmp *.temp ~$* *.bak Thumbs.db" }
		excludeDir := share.Params["recycle:exclude_dir"]
		if excludeDir == "" { excludeDir = "/tmp /cache .recycle" }

		section.Key("recycle:repository").SetValue(repo)
		section.Key("recycle:keeptree").SetValue("yes")
		section.Key("recycle:versions").SetValue("yes")
		section.Key("recycle:touch").SetValue("yes")
		section.Key("recycle:directory_mode").SetValue("0770")
		section.Key("recycle:exclude").SetValue(exclude)
		section.Key("recycle:exclude_dir").SetValue(excludeDir)
	} else {
		for _, k := range section.KeyStrings() {
			if strings.HasPrefix(k, "recycle:") { section.DeleteKey(k) }
		}
	}

	if share.IsAudit {
		vfs = append(vfs, "full_audit")
		section.Key("full_audit:prefix").SetValue("%u|%I|%m|%S")
		success := "mkdir rename unlink"
		if share.AuditOpen { success += " open" }
		section.Key("full_audit:success").SetValue(success)
		section.Key("full_audit:failure").SetValue("none")
		section.Key("full_audit:facility").SetValue("local7")
		section.Key("full_audit:priority").SetValue("NOTICE")
	} else {
		for _, k := range section.KeyStrings() {
			if strings.HasPrefix(k, "full_audit:") { section.DeleteKey(k) }
		}
	}
	if share.IsShadowCopy {
		vfs = append(vfs, "shadow_copy2")
		section.Key("shadow:snapdir").SetValue(".snapshots")
		section.Key("shadow:sort").SetValue("desc")
		section.Key("shadow:format").SetValue("@GMT-%Y.%m.%d-%H.%M.%S")
	} else {
		section.DeleteKey("shadow:snapdir")
		section.DeleteKey("shadow:sort")
		section.DeleteKey("shadow:format")
	}

	section.Key("vfs objects").SetValue(strings.Join(vfs, " "))

	if err := validateAndSaveSmbConf(cfg, path); err != nil {
		http.Error(w, "Ошибка сохранения smb.conf: "+err.Error(), http.StatusBadRequest)
		return
	}
	logAdminAction(r, "share.save", "name="+share.Name+" path="+share.Path)
	w.WriteHeader(http.StatusOK)
}

func deleteShare(w http.ResponseWriter, r *http.Request) {
	var req struct{ Name string `json:"name"` }
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", 400)
		return
	}

	path := getSmbConfPath()

	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Failed to load smb.conf", 500)
		return
	}

	cfg.DeleteSection(req.Name)
	if err := validateAndSaveSmbConf(cfg, path); err != nil {
		http.Error(w, "Ошибка сохранения smb.conf: "+err.Error(), http.StatusBadRequest)
		return
	}
	logAdminAction(r, "share.delete", "name="+req.Name)
	w.WriteHeader(http.StatusOK)
}

func getGlobalConfig(w http.ResponseWriter, r *http.Request) {
	path := getSmbConfPath()

	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Failed to load smb.conf", 500)
		return
	}

	global := GlobalConfig{
		Params: cfg.Section("global").KeysHash(),
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(global)
}

func saveGlobalConfig(w http.ResponseWriter, r *http.Request) {
	var config GlobalConfig
	if err := json.NewDecoder(r.Body).Decode(&config); err != nil {
		http.Error(w, "Bad request", 400)
		return
	}

	path := getSmbConfPath()

	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Failed to load smb.conf", 500)
		return
	}

	section := cfg.Section("global")
	for k, v := range config.Params {
		if v != "" {
			section.Key(k).SetValue(v)
		} else {
			section.DeleteKey(k)
		}
	}

	if err := validateAndSaveSmbConf(cfg, path); err != nil {
		http.Error(w, "Ошибка сохранения smb.conf: "+err.Error(), http.StatusBadRequest)
		return
	}
	logAdminAction(r, "global.save", fmt.Sprintf("keys=%d", len(config.Params)))
	w.WriteHeader(http.StatusOK)
}

// validateAndSaveSmbConf записывает конфиг без обратных кавычек вокруг ключей с ":",
// проверяет его через testparm (если установлен) и атомарно заменяет основной файл
func validateAndSaveSmbConf(cfg *ini.File, targetPath string) error {
	var buf bytes.Buffer
	if _, err := cfg.WriteTo(&buf); err != nil {
		return err
	}
	// gopkg.in/ini.v1 оборачивает ключи с ":" в обратные кавычки; снимаем их для Samba
	lines := strings.Split(buf.String(), "\n")
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "`") {
			if eqIdx := strings.Index(trimmed, "="); eqIdx > 0 {
				rawKey := strings.TrimSpace(trimmed[:eqIdx])
				if strings.HasPrefix(rawKey, "`") && strings.HasSuffix(rawKey, "`") {
					cleanKey := strings.Trim(rawKey, "`")
					lines[i] = cleanKey + " = " + strings.TrimSpace(trimmed[eqIdx+1:])
				}
			}
		}
	}
	content := strings.Join(lines, "\n")

	tmpFile, err := os.CreateTemp(filepath.Dir(targetPath), "smb.conf.tmp.*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	if _, err := tmpFile.WriteString(content); err != nil {
		tmpFile.Close()
		return err
	}
	if err := tmpFile.Close(); err != nil {
		return err
	}

	// Если testparm доступен в системе — валидируем конфиг до перезаписи
	if testparmPath, err := exec.LookPath("testparm"); err == nil {
		if out, err := exec.Command(testparmPath, "-s", tmpPath).CombinedOutput(); err != nil {
			return fmt.Errorf("ошибка testparm: %s", strings.TrimSpace(string(out)))
		}
	}

	createConfigBackup()
	return os.Rename(tmpPath, targetPath)
}

func createConfigBackup() {
	path := getSmbConfPath()

	backupDir := appConfig.BackupsDir
	if backupDir == "" {
		backupDir = "backups"
	}
	if err := os.MkdirAll(backupDir, 0750); err != nil {
		log.Printf("Ошибка создания папки бэкапов %s: %v", backupDir, err)
		return
	}

	input, err := os.ReadFile(path)
	if err != nil {
		log.Printf("Ошибка чтения %s для бэкапа: %v", path, err)
		return
	}

	// Формат с миллисекундами + числовой суффикс при коллизии
	timestamp := time.Now().Format("20060102_150405.000")
	backupPath := filepath.Join(backupDir, "smb.conf."+timestamp)
	for i := 1; ; i++ {
		if _, err := os.Stat(backupPath); os.IsNotExist(err) {
			break
		}
		backupPath = filepath.Join(backupDir, fmt.Sprintf("smb.conf.%s_%d", timestamp, i))
	}

	if err := os.WriteFile(backupPath, input, 0600); err != nil {
		log.Printf("Ошибка записи бэкапа %s: %v", backupPath, err)
		return
	}

	// Ротация: учитываем только файлы с префиксом smb.conf.
	files, err := os.ReadDir(backupDir)
	if err != nil {
		log.Printf("Ошибка чтения папки бэкапов %s: %v", backupDir, err)
		return
	}
	var backups []os.DirEntry
	for _, f := range files {
		if !f.IsDir() && strings.HasPrefix(f.Name(), "smb.conf.") {
			backups = append(backups, f)
		}
	}
	for len(backups) > 10 {
		oldestIdx := 0
		for i := 1; i < len(backups); i++ {
			if backups[i].Name() < backups[oldestIdx].Name() {
				oldestIdx = i
			}
		}
		oldPath := filepath.Join(backupDir, backups[oldestIdx].Name())
		if err := os.Remove(oldPath); err != nil {
			log.Printf("Ошибка удаления старого бэкапа %s: %v", oldPath, err)
		}
		backups = append(backups[:oldestIdx], backups[oldestIdx+1:]...)
	}
}
