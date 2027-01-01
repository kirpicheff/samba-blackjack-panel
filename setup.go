package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	"gopkg.in/ini.v1"
)

// SetupState хранит состояние прохождения мастера первоначальной настройки
type SetupState struct {
	Completed   bool   `json:"completed"`
	CompletedAt string `json:"completed_at,omitempty"`
	Skipped     bool   `json:"skipped,omitempty"`
}

// SetupShareRequest описывает параметры первой шары из мастера настройки
type SetupShareRequest struct {
	Create        bool   `json:"create"`
	Preset        string `json:"preset"` // "guest", "private", "readonly"
	Name          string `json:"name"`
	Path          string `json:"path"`
	Comment       string `json:"comment"`
	EnableRecycle bool   `json:"enable_recycle"`
	ReadonlyGuest bool   `json:"readonly_guest"`
}

// SetupUserRequest описывает первого Samba-пользователя для приватной шары
type SetupUserRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// SetupCompleteRequest описывает данные, отправляемые мастером настройки
type SetupCompleteRequest struct {
	NewAdminPassword string            `json:"new_admin_password"`
	Workgroup        string            `json:"workgroup"`
	NetbiosName      string            `json:"netbios_name"`
	EnableWSDD       bool              `json:"enable_wsdd"`
	EnableAvahi      bool              `json:"enable_avahi"`
	Share            SetupShareRequest `json:"share"`
	User             SetupUserRequest  `json:"user"`
}

var forbiddenShareRoots = []string{
	"/", "/etc", "/usr", "/var", "/bin", "/sbin", "/boot",
	"/proc", "/sys", "/lib", "/lib64", "/dev", "/run", "/root", "/opt",
}

func loadSetupState() SetupState {
	var state SetupState
	data, err := os.ReadFile(appConfig.SetupStatePath)
	if err != nil {
		return state
	}
	if err := json.Unmarshal(data, &state); err != nil {
		log.Printf("Ошибка разбора %s: %v", appConfig.SetupStatePath, err)
	}
	return state
}

func saveSetupState(state SetupState) error {
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(appConfig.SetupStatePath, data, 0600)
}

func isDefaultAdminPassword() bool {
	adminsMu.RLock()
	defer adminsMu.RUnlock()
	for _, a := range admins {
		if a.Username == "admin" {
			return bcrypt.CompareHashAndPassword([]byte(a.Hash), []byte("admin")) == nil
		}
	}
	return false
}

func detectLocalIPv4() string {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return "localhost"
	}
	for _, addr := range addrs {
		ipNet, ok := addr.(*net.IPNet)
		if !ok || ipNet.IP.IsLoopback() {
			continue
		}
		if ip4 := ipNet.IP.To4(); ip4 != nil {
			return ip4.String()
		}
	}
	return "localhost"
}

func isAllowedWizardSharePath(rawPath string) bool {
	clean := filepath.Clean(strings.TrimSpace(rawPath))
	if clean == "" || clean == "." {
		return false
	}
	if runtime.GOOS != "windows" {
		if !filepath.IsAbs(clean) {
			return false
		}
		for _, forbidden := range forbiddenShareRoots {
			if clean == forbidden {
				return false
			}
			// Блокируем поддиректории критических системных разделов (кроме /var/lib и /srv)
			if forbidden != "/" && forbidden != "/var" && strings.HasPrefix(clean, forbidden+"/") {
				return false
			}
		}
	}
	return true
}

func isValidShareName(name string) bool {
	n := strings.TrimSpace(name)
	if n == "" || strings.EqualFold(n, "global") || strings.EqualFold(n, "DEFAULT") {
		return false
	}
	return !strings.ContainsAny(n, "[]/\\\r\n\x00")
}

func sanitizeSingleLine(v string) string {
	v = strings.TrimSpace(v)
	v = strings.ReplaceAll(v, "\r", "")
	v = strings.ReplaceAll(v, "\n", "")
	return v
}

func getSetupStatusHandler(w http.ResponseWriter, r *http.Request) {
	state := loadSetupState()
	sharesCount := 0
	if cfg, err := ini.Load(getSmbConfPath()); err == nil {
		for _, s := range cfg.Sections() {
			name := s.Name()
			if name != "DEFAULT" && name != "global" {
				sharesCount++
			}
		}
	}
	hostname, _ := os.Hostname()
	resp := map[string]interface{}{
		"completed":        state.Completed,
		"skipped":          state.Skipped,
		"default_password": isDefaultAdminPassword(),
		"shares_count":     sharesCount,
		"server_ip":        detectLocalIPv4(),
		"hostname":         hostname,
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func skipSetupHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	state := SetupState{
		Completed:   true,
		Skipped:     true,
		CompletedAt: time.Now().Format(time.RFC3339),
	}
	if err := saveSetupState(state); err != nil {
		http.Error(w, "Ошибка сохранения состояния мастера: "+err.Error(), http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "setup.skip", "")
	w.WriteHeader(http.StatusOK)
}

func completeSetupHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req SetupCompleteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}

	warnings := []string{}
	sess, _ := getCurrentSession(r)

	// 1. Валидация нового пароля администратора панели (если передан)
	if req.NewAdminPassword != "" && len(req.NewAdminPassword) < 6 {
		http.Error(w, "Новый пароль администратора панели должен быть не короче 6 символов", http.StatusBadRequest)
		return
	}

	// 2. Валидация параметров первой шары
	shareName := strings.TrimSpace(req.Share.Name)
	sharePath := filepath.Clean(strings.TrimSpace(req.Share.Path))
	preset := req.Share.Preset
	if req.Share.Create {
		if preset != "guest" && preset != "private" && preset != "readonly" {
			http.Error(w, "Неизвестный пресет общего ресурса", http.StatusBadRequest)
			return
		}
		if !isValidShareName(shareName) {
			http.Error(w, "Некорректное имя общего ресурса", http.StatusBadRequest)
			return
		}
		if !isAllowedWizardSharePath(sharePath) {
			http.Error(w, "Указанный путь недопустим для общего ресурса", http.StatusBadRequest)
			return
		}
		if preset == "private" {
			req.User.Username = strings.TrimSpace(req.User.Username)
			if !reValidUnixName.MatchString(req.User.Username) || strings.HasPrefix(req.User.Username, "-") {
				http.Error(w, "Некорректное имя пользователя Samba", http.StatusBadRequest)
				return
			}
			if len(req.User.Password) < 6 {
				http.Error(w, "Пароль пользователя Samba должен быть не короче 6 символов", http.StatusBadRequest)
				return
			}
		}
	}

	// 3. Обновляем smb.conf
	confPath := getSmbConfPath()
	cfg, err := ini.Load(confPath)
	if err != nil {
		http.Error(w, "Не удалось прочитать smb.conf: "+err.Error(), http.StatusInternalServerError)
		return
	}

	globalSec := cfg.Section("global")
	if wg := strings.ToUpper(sanitizeSingleLine(req.Workgroup)); wg != "" {
		globalSec.Key("workgroup").SetValue(wg)
	}
	if nb := strings.ToUpper(sanitizeSingleLine(req.NetbiosName)); nb != "" {
		globalSec.Key("netbios name").SetValue(nb)
	}

	if req.Share.Create {
		needsGuest := preset == "guest" || (preset == "readonly" && req.Share.ReadonlyGuest)
		if needsGuest {
			globalSec.Key("map to guest").SetValue("Bad User")
		}

		section := cfg.Section(shareName)
		section.Key("path").SetValue(sharePath)
		section.Key("browseable").SetValue("yes")
		if comment := sanitizeSingleLine(req.Share.Comment); comment != "" {
			section.Key("comment").SetValue(comment)
		}

		vfs := []string{"acl_xattr"}
		switch preset {
		case "guest":
			section.Key("guest ok").SetValue("yes")
			section.Key("read only").SetValue("no")
			section.Key("create mask").SetValue("0666")
			section.Key("directory mask").SetValue("0777")
			section.Key("force user").SetValue("nobody")
		case "private":
			section.Key("guest ok").SetValue("no")
			section.Key("read only").SetValue("no")
			section.Key("valid users").SetValue(req.User.Username)
			section.Key("create mask").SetValue("0660")
			section.Key("directory mask").SetValue("0770")
		case "readonly":
			if req.Share.ReadonlyGuest {
				section.Key("guest ok").SetValue("yes")
			} else {
				section.Key("guest ok").SetValue("no")
			}
			section.Key("read only").SetValue("yes")
		}

		if req.Share.EnableRecycle {
			vfs = append(vfs, "recycle")
			repo := ".recycle/%U"
			if needsGuest {
				repo = ".recycle/guest"
			}
			section.Key("recycle:repository").SetValue(repo)
			section.Key("recycle:keeptree").SetValue("yes")
			section.Key("recycle:versions").SetValue("yes")
			section.Key("recycle:touch").SetValue("yes")
			section.Key("recycle:directory_mode").SetValue("0770")
			section.Key("recycle:exclude").SetValue("*.tmp *.temp ~$* *.bak Thumbs.db")
			section.Key("recycle:exclude_dir").SetValue("/tmp /cache .recycle")
		}
		section.Key("vfs objects").SetValue(strings.Join(vfs, " "))
	}

	if err := validateAndSaveSmbConf(cfg, confPath); err != nil {
		http.Error(w, "Ошибка сохранения smb.conf: "+err.Error(), http.StatusBadRequest)
		return
	}

	// 4. Меняем пароль текущего администратора панели (если указан)
	if req.NewAdminPassword != "" && sess.Username != "" {
		newHash, err := bcrypt.GenerateFromPassword([]byte(req.NewAdminPassword), bcrypt.DefaultCost)
		if err != nil {
			http.Error(w, "Ошибка хеширования пароля", http.StatusInternalServerError)
			return
		}
		adminsMu.Lock()
		for i, a := range admins {
			if a.Username == sess.Username {
				admins[i].Hash = string(newHash)
				break
			}
		}
		saveAdminsNoLock()
		adminsMu.Unlock()
		logAdminAction(r, "setup.admin_password_change", "username="+sess.Username)
	}

	// 5. На Linux создаём папку, пользователя и управляем сервисами
	if runtime.GOOS != "windows" {
		if req.Share.Create {
			if err := os.MkdirAll(sharePath, 0755); err != nil {
				warnings = append(warnings, "Не удалось создать папку ресурса: "+err.Error())
			} else if preset == "guest" {
				if err := os.Chmod(sharePath, 0777); err != nil {
					warnings = append(warnings, "Не удалось выставить права 0777: "+err.Error())
				}
				if out, err := exec.Command("chown", "nobody:nogroup", "--", sharePath).CombinedOutput(); err != nil {
					warnings = append(warnings, "Не удалось сменить владельца папки: "+strings.TrimSpace(string(out)))
				}
			}
			if preset == "private" {
				// Если системного пользователя ещё нет — создаём без домашней папки и shell
				if err := exec.Command("id", "--", req.User.Username).Run(); err != nil {
					if out, err := exec.Command("useradd", "-M", "-s", "/usr/sbin/nologin", "--", req.User.Username).CombinedOutput(); err != nil {
						warnings = append(warnings, "Не удалось создать системного пользователя: "+strings.TrimSpace(string(out)))
					}
				}
				cmd := exec.Command("smbpasswd", "-a", "-s", req.User.Username)
				cmd.Stdin = strings.NewReader(req.User.Password + "\n" + req.User.Password + "\n")
				if out, err := cmd.CombinedOutput(); err != nil {
					warnings = append(warnings, "Не удалось добавить пользователя в Samba: "+strings.TrimSpace(string(out)))
				}
			}
		}

		if req.EnableWSDD {
			if out, err := exec.Command("systemctl", "enable", "--now", "wsdd2").CombinedOutput(); err != nil {
				warnings = append(warnings, "wsdd2: "+strings.TrimSpace(string(out)))
			}
		}
		if req.EnableAvahi {
			if out, err := exec.Command("systemctl", "enable", "--now", "avahi-daemon").CombinedOutput(); err != nil {
				warnings = append(warnings, "avahi-daemon: "+strings.TrimSpace(string(out)))
			}
		}
		if out, err := exec.Command("systemctl", "reload", "smbd").CombinedOutput(); err != nil {
			warnings = append(warnings, "Перезагрузка smbd: "+strings.TrimSpace(string(out)))
		}
	}

	// 6. Сохраняем флаг завершения мастера
	state := SetupState{
		Completed:   true,
		CompletedAt: time.Now().Format(time.RFC3339),
	}
	if err := saveSetupState(state); err != nil {
		log.Printf("Ошибка записи %s: %v", appConfig.SetupStatePath, err)
	}
	logAdminAction(r, "setup.complete", fmt.Sprintf("share_create=%v preset=%s share=%s", req.Share.Create, preset, shareName))

	serverAddr := detectLocalIPv4()
	if nb := sanitizeSingleLine(req.NetbiosName); nb != "" {
		serverAddr = nb
	}
	winURL := ""
	macURL := ""
	if req.Share.Create && shareName != "" {
		winURL = fmt.Sprintf(`\\%s\%s`, serverAddr, shareName)
		macURL = fmt.Sprintf(`smb://%s/%s`, serverAddr, shareName)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ok":          true,
		"share_name":  shareName,
		"server_addr": serverAddr,
		"windows_url": winURL,
		"macos_url":   macURL,
		"warnings":    warnings,
	})
}

