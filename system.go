package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"gopkg.in/ini.v1"
)

var (
	reValidOctalMode = regexp.MustCompile(`^[0-7]{3,4}$`)
	reValidUnixName  = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)
	allowedActions   = map[string]bool{"start": true, "stop": true, "restart": true, "reload": true}
	allowedDiscovery = map[string]bool{"wsdd2": true, "avahi-daemon": true}
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		origin := r.Header.Get("Origin")
		if origin == "" {
			return false
		}
		u, err := url.Parse(origin)
		if err != nil {
			return false
		}
		return strings.EqualFold(u.Host, r.Host)
	},
}

func getSambaStatus(w http.ResponseWriter, r *http.Request) {
	cmd := exec.Command("smbstatus", "--json")
	output, err := cmd.Output()
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"version": "MOCK-MODE", "sessions": {}, "open_files": {}}`)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(output)
}

func getUsers(w http.ResponseWriter, r *http.Request) {
	cmd := exec.Command("pdbedit", "-L")
	output, err := cmd.Output()
	if err != nil {
		users := []SambaUser{
			{Username: "admin", UID: "1000", FullName: "System Administrator"},
			{Username: "user1", UID: "1001", FullName: "Иван Иванов"},
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(users)
		return
	}

	var users []SambaUser
	lines := strings.Split(string(output), "\n")
	for _, line := range lines {
		if strings.TrimSpace(line) == "" { continue }
		parts := strings.Split(line, ":")
		if len(parts) >= 3 {
			users = append(users, SambaUser{
				Username: parts[0],
				UID:      parts[1],
				FullName: strings.TrimSpace(parts[2]),
			})
		}
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(users)
}

func saveUserHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	json.NewDecoder(r.Body).Decode(&req)

	checkCmd := exec.Command("pdbedit", "-L", "-u", req.Username)
	err := checkCmd.Run()

	var cmd *exec.Cmd
	if err != nil {
		cmd = exec.Command("smbpasswd", "-a", "-s", req.Username)
	} else {
		cmd = exec.Command("smbpasswd", "-s", req.Username)
	}

	cmd.Stdin = strings.NewReader(req.Password + "\n" + req.Password + "\n")
	if output, err := cmd.CombinedOutput(); err != nil {
		if runtime.GOOS == "windows" {
			w.WriteHeader(http.StatusOK)
			return
		}
		http.Error(w, "Ошибка Samba: "+string(output), 500)
		return
	}
	logAdminAction(r, "user.save", "username="+req.Username)
	w.WriteHeader(http.StatusOK)
}

func deleteUserHandler(w http.ResponseWriter, r *http.Request) {
	var req struct{ Username string `json:"username"` }
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	cmd := exec.Command("pdbedit", "-x", "-u", req.Username)
	if output, err := cmd.CombinedOutput(); err != nil {
		if runtime.GOOS == "windows" {
			w.WriteHeader(http.StatusOK)
			return
		}
		http.Error(w, "Ошибка: "+string(output), 500)
		return
	}
	logAdminAction(r, "user.delete", "username="+req.Username)
	w.WriteHeader(http.StatusOK)
}

func getGroups(w http.ResponseWriter, r *http.Request) {
	if runtime.GOOS == "windows" {
		groups := []SambaGroup{
			{Name: "smb_admins", GID: "2000", Members: []string{"admin"}},
			{Name: "users", GID: "2001", Members: []string{"user1", "admin"}},
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(groups)
		return
	}

	cmd := exec.Command("getent", "group")
	output, _ := cmd.Output()
	var groups []SambaGroup
	lines := strings.Split(string(output), "\n")
	for _, line := range lines {
		if strings.TrimSpace(line) == "" { continue }
		parts := strings.Split(line, ":")
		if len(parts) >= 4 {
			members := []string{}
			if parts[3] != "" { members = strings.Split(parts[3], ",") }
			groups = append(groups, SambaGroup{Name: parts[0], GID: parts[2], Members: members})
		}
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(groups)
}

func saveGroupHandler(w http.ResponseWriter, r *http.Request) {
	var req struct { Name string `json:"name"` }
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if out, err := exec.Command("groupadd", req.Name).CombinedOutput(); err != nil {
		http.Error(w, "Ошибка создания группы: "+string(out), http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "group.create", "group="+req.Name)
	w.WriteHeader(http.StatusOK)
}

func deleteGroupHandler(w http.ResponseWriter, r *http.Request) {
	var req struct { Name string `json:"name"` }
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if out, err := exec.Command("groupdel", req.Name).CombinedOutput(); err != nil {
		http.Error(w, "Ошибка удаления группы: "+string(out), http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "group.delete", "group="+req.Name)
	w.WriteHeader(http.StatusOK)
}

func toggleGroupMemberHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Group    string `json:"group"`
		Username string `json:"username"`
		Action   string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}
	var cmd *exec.Cmd
	if req.Action == "add" {
		cmd = exec.Command("gpasswd", "-a", req.Username, req.Group)
	} else {
		cmd = exec.Command("gpasswd", "-d", req.Username, req.Group)
	}
	if out, err := cmd.CombinedOutput(); err != nil {
		http.Error(w, "Ошибка изменения состава группы: "+string(out), http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "group.member", fmt.Sprintf("group=%s user=%s action=%s", req.Group, req.Username, req.Action))
	w.WriteHeader(http.StatusOK)
}

func applyServiceConfig(w http.ResponseWriter, r *http.Request) {
	path := getSmbConfPath()
	testCmd := exec.Command("testparm", "-s", path)
	if output, err := testCmd.CombinedOutput(); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		w.Write(output)
		return
	}
	if runtime.GOOS == "linux" {
		if err := exec.Command("systemctl", "reload", "smbd").Run(); err != nil {
			log.Printf("Ошибка перезагрузки smbd: %v", err)
		}
	}
	logAdminAction(r, "service.apply", "config="+path)
	w.WriteHeader(http.StatusOK)
}

func getServiceStatus(w http.ResponseWriter, r *http.Request) {
	if runtime.GOOS == "windows" {
		w.Write([]byte("active"))
		return
	}
	cmd := exec.Command("systemctl", "is-active", "smbd")
	output, _ := cmd.Output()
	w.Write([]byte(strings.TrimSpace(string(output))))
}

func controlServiceHandler(w http.ResponseWriter, r *http.Request) {
	var req struct{ Action string `json:"action"` }
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	if !allowedActions[req.Action] {
		http.Error(w, "Недопустимое действие сервиса", http.StatusBadRequest)
		return
	}
	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if out, err := exec.Command("systemctl", req.Action, "smbd").CombinedOutput(); err != nil {
		http.Error(w, "Ошибка systemctl: "+string(out), http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "service.control", "action="+req.Action)
	w.WriteHeader(http.StatusOK)
}

func getDiscoveryStatus(w http.ResponseWriter, r *http.Request) {
	type ServiceStatus struct {
		Name   string `json:"name"`
		Active bool   `json:"active"`
		Installed bool `json:"installed"`
	}
	services := []string{"wsdd2", "avahi-daemon"}
	var results []ServiceStatus
	for _, s := range services {
		active := false
		installed := true
		if runtime.GOOS != "windows" {
			cmd := exec.Command("systemctl", "is-active", s)
			out, _ := cmd.Output()
			active = strings.TrimSpace(string(out)) == "active"
			checkCmd := exec.Command("systemctl", "list-unit-files", s+".service")
			checkOut, _ := checkCmd.Output()
			installed = strings.Contains(string(checkOut), s+".service")
		} else { active = true }
		results = append(results, ServiceStatus{Name: s, Active: active, Installed: installed})
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(results)
}

func controlDiscoveryHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Service string `json:"service"`
		Action  string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}
	if !allowedDiscovery[req.Service] || (req.Action != "start" && req.Action != "stop" && req.Action != "restart") {
		http.Error(w, "Недопустимый сервис или действие", http.StatusBadRequest)
		return
	}
	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if out, err := exec.Command("systemctl", req.Action, req.Service).CombinedOutput(); err != nil {
		http.Error(w, "Ошибка systemctl: "+string(out), http.StatusInternalServerError)
		return
	}
	logAdminAction(r, "discovery.control", "service="+req.Service+" action="+req.Action)
	w.WriteHeader(http.StatusOK)
}

func getLogsHandler(w http.ResponseWriter, r *http.Request) {
	logFile := "/var/log/samba/log.smbd"
	if runtime.GOOS == "windows" {
		w.Write([]byte("MOCK LOGS: [2026/04/30 15:30:00] smbd version 4.15.13 started.\n[2026/04/30 15:31:05] Request from 192.168.1.50 accepted.\n"))
		return
	}
	cmd := exec.Command("tail", "-n", "200", logFile)
	output, _ := cmd.CombinedOutput()
	w.Write(output)
}

func wsLogsHandler(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	logFile := "/var/log/samba/log.smbd"
	if runtime.GOOS == "windows" {
		// Mock streaming for Windows
		for i := 0; i < 10; i++ {
			msg := fmt.Sprintf("[LIVE MOCK] New log entry %d\n", i)
			if err := conn.WriteMessage(websocket.TextMessage, []byte(msg)); err != nil {
				return
			}
			time.Sleep(2 * time.Second)
		}
		return
	}

	cmd := exec.Command("tail", "-f", "-n", "100", logFile)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return
	}
	if err := cmd.Start(); err != nil {
		return
	}
	defer cmd.Process.Kill()

	buf := make([]byte, 1024)
	for {
		n, err := stdout.Read(buf)
		if err != nil {
			break
		}
		if err := conn.WriteMessage(websocket.TextMessage, buf[:n]); err != nil {
			break
		}
	}
}

func getDiskUsageHandler(w http.ResponseWriter, r *http.Request) {
	if runtime.GOOS == "windows" {
		usage := []DiskUsage{{Path: "/data", MountPoint: "/dev/sda1", Total: "1.8T", Used: "450G", Free: "1.3T", Percent: 25, Shares: []string{"Обмен"}}}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(usage)
		return
	}
	path := getSmbConfPath()
	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Не удалось прочитать smb.conf", http.StatusInternalServerError)
		return
	}
	uniquePaths := make(map[string]bool)
	for _, section := range cfg.Sections() {
		if p := section.Key("path").String(); p != "" { uniquePaths[p] = true }
	}
	var results []DiskUsage
	seenMounts := make(map[string]bool)
	for p := range uniquePaths {
		cmd := exec.Command("df", "-h", "--output=source,size,used,avail,pcent,target", p)
		out, err := cmd.Output()
		if err != nil { continue }
		lines := strings.Split(strings.TrimSpace(string(out)), "\n")
		if len(lines) < 2 { continue }
		fields := strings.Fields(lines[1])
		if len(fields) < 6 { continue }
		mount := fields[5]
		if seenMounts[mount] { continue }
		seenMounts[mount] = true
		var percent float64
		fmt.Sscanf(strings.TrimSuffix(fields[4], "%"), "%f", &percent)
		usage := DiskUsage{Path: p, MountPoint: fields[0], Total: fields[1], Used: fields[2], Free: fields[3], Percent: percent, Shares: []string{}}
		for _, section := range cfg.Sections() {
			sp := section.Key("path").String()
			if sp == "" {
				continue
			}
			cleanSP := filepath.Clean(sp)
			cleanMount := filepath.Clean(mount)
			if cleanMount == "/" {
				if cleanSP == "/" || strings.HasPrefix(cleanSP, "/") {
					// Для корня добавляем только если это та же точка монтирования
					if cleanSP == p || filepath.Dir(cleanSP) == "/" {
						usage.Shares = append(usage.Shares, section.Name())
					}
				}
			} else if cleanSP == cleanMount || strings.HasPrefix(cleanSP, cleanMount+"/") {
				usage.Shares = append(usage.Shares, section.Name())
			}
		}
		results = append(results, usage)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(results)
}

func getAuditLogsHandler(w http.ResponseWriter, r *http.Request) {
	if runtime.GOOS == "windows" {
		logs := []AuditEntry{{Timestamp: "2026/04/30 13:45:10", User: "admin", Action: "unlink", File: "test.docx"}}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(logs)
		return
	}
	cmd := exec.Command("grep", "smbd_audit", "/var/log/syslog")
	output, _ := cmd.CombinedOutput()
	var entries []AuditEntry
	lines := strings.Split(string(output), "\n")
	start := len(lines) - 100
	if start < 0 { start = 0 }
	for i := len(lines) - 1; i >= start; i-- {
		line := lines[i]
		if !strings.Contains(line, "smbd_audit:") { continue }
		parts := strings.Split(line, "smbd_audit:")
		data := strings.Split(strings.TrimSpace(parts[1]), "|")
		if len(data) < 7 { continue }
		entries = append(entries, AuditEntry{
			Timestamp: strings.Fields(line)[0] + " " + strings.Fields(line)[1] + " " + strings.Fields(line)[2],
			User:      data[0], IP: data[1], Action: data[4], File: data[6],
		})
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(entries)
}

func clearRecycleBinsHandler(w http.ResponseWriter, r *http.Request) {
	type RecycleClearResult struct {
		Share   string `json:"share"`
		Cleared int    `json:"cleared"`
		Error   string `json:"error,omitempty"`
	}
	path := getSmbConfPath()
	cfg, err := ini.Load(path)
	if err != nil {
		http.Error(w, "Не удалось прочитать smb.conf", http.StatusInternalServerError)
		return
	}
	results := []RecycleClearResult{}
	for _, section := range cfg.Sections() {
		if !strings.Contains(section.Key("vfs objects").String(), "recycle") {
			continue
		}
		res := RecycleClearResult{Share: section.Name()}
		sharePath := section.Key("path").String()
		repo := section.Key("recycle:repository").String()
		if repo == "" {
			repo = ".recycle"
		}
		fullPath := filepath.Join(sharePath, strings.Split(repo, "/")[0])
		if runtime.GOOS == "windows" {
			results = append(results, res)
			continue
		}
		if !isPathSafe(fullPath) {
			res.Error = "Путь корзины вне разрешённой директории"
			results = append(results, res)
			continue
		}
		files, err := os.ReadDir(fullPath)
		if err != nil {
			res.Error = err.Error()
			results = append(results, res)
			continue
		}
		for _, f := range files {
			if err := os.RemoveAll(filepath.Join(fullPath, f.Name())); err != nil {
				res.Error = err.Error()
			} else {
				res.Cleared++
			}
		}
		results = append(results, res)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(results)
}

func getPathPermissionsHandler(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		http.Error(w, "Path is required", 400)
		return
	}
	if !isPathSafe(path) {
		http.Error(w, "Доступ запрещен: путь вне разрешенных директорий", http.StatusForbidden)
		return
	}

	if runtime.GOOS == "windows" {
		perms := PathPermissions{
			Path:  path,
			Owner: "admin",
			Group: "admins",
			Mode:  "0755",
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(perms)
		return
	}

	cmd := exec.Command("stat", "-c", "%U:%G:%a", "--", path)
	out, err := cmd.Output()
	if err != nil {
		http.Error(w, "Failed to get stats: "+err.Error(), 500)
		return
	}

	parts := strings.Split(strings.TrimSpace(string(out)), ":")
	if len(parts) < 3 {
		http.Error(w, "Invalid stat output", 500)
		return
	}

	perms := PathPermissions{
		Path:  path,
		Owner: parts[0],
		Group: parts[1],
		Mode:  parts[2],
	}

	// Попытка получить ACL, если утилита установлена
	aclCmd := exec.Command("getfacl", "-cp", "--", path)
	aclOut, _ := aclCmd.Output()
	perms.ACLs = string(aclOut)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(perms)
}

func updatePathPermissionsHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path      string `json:"path"`
		Owner     string `json:"owner"`
		Group     string `json:"group"`
		Mode      string `json:"mode"`
		Recursive bool   `json:"recursive"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", 400)
		return
	}
	if !isPathSafe(req.Path) {
		http.Error(w, "Доступ запрещен: путь вне разрешенных директорий", http.StatusForbidden)
		return
	}
	if req.Owner != "" && (!reValidUnixName.MatchString(req.Owner) || strings.HasPrefix(req.Owner, "-")) {
		http.Error(w, "Некорректное имя владельца", http.StatusBadRequest)
		return
	}
	if req.Group != "" && (!reValidUnixName.MatchString(req.Group) || strings.HasPrefix(req.Group, "-")) {
		http.Error(w, "Некорректное имя группы", http.StatusBadRequest)
		return
	}
	if req.Mode != "" && !reValidOctalMode.MatchString(req.Mode) {
		http.Error(w, "Некорректный формат прав (ожидается 3-4 восьмеричные цифры)", http.StatusBadRequest)
		return
	}

	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}

	// Chown
	if req.Owner != "" && req.Group != "" {
		args := []string{req.Owner + ":" + req.Group, "--", req.Path}
		if req.Recursive {
			args = append([]string{"-R"}, args...)
		}
		if out, err := exec.Command("chown", args...).CombinedOutput(); err != nil {
			http.Error(w, "Chown error: "+string(out), 500)
			return
		}
	}

	// Chmod
	if req.Mode != "" {
		args := []string{req.Mode, "--", req.Path}
		if req.Recursive {
			args = append([]string{"-R"}, args...)
		}
		if out, err := exec.Command("chmod", args...).CombinedOutput(); err != nil {
			http.Error(w, "Chmod error: "+string(out), 500)
			return
		}
	}

	logAdminAction(r, "fs.permissions", fmt.Sprintf("path=%s owner=%s group=%s mode=%s recursive=%v", req.Path, req.Owner, req.Group, req.Mode, req.Recursive))
	w.WriteHeader(http.StatusOK)
}

func getOpenFilesHandler(w http.ResponseWriter, r *http.Request) {
	cmd := exec.Command("smbstatus", "-L", "--json")
	output, err := cmd.Output()
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"locks": {"sharemode": []}}`)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(output)
}

func closeOpenFileHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PID string `json:"pid"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad Request", 400)
		return
	}

	pid, err := strconv.Atoi(strings.TrimSpace(req.PID))
	if err != nil || pid <= 0 {
		http.Error(w, "Некорректный PID", http.StatusBadRequest)
		return
	}
	pidStr := strconv.Itoa(pid)

	if runtime.GOOS == "windows" {
		w.WriteHeader(http.StatusOK)
		return
	}

	// Проверяем, что процесс действительно smbd, чтобы нельзя было завершить произвольный процесс
	commBytes, err := os.ReadFile(filepath.Join("/proc", pidStr, "comm"))
	if err != nil {
		http.Error(w, "Процесс не найден", http.StatusNotFound)
		return
	}
	if strings.TrimSpace(string(commBytes)) != "smbd" {
		http.Error(w, "Запрещено: завершение разрешено только для процессов smbd", http.StatusForbidden)
		return
	}

	cmd := exec.Command("kill", "-9", pidStr)
	if err := cmd.Run(); err != nil {
		http.Error(w, "Не удалось закрыть файл: "+err.Error(), 500)
		return
	}

	logAdminAction(r, "openfile.close", "pid="+pidStr)
	w.WriteHeader(http.StatusOK)
}
