package main

import (
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// AppConfig хранит настройки приложения, загружаемые из переменных окружения
type AppConfig struct {
	Port           string
	SmbConfPath    string
	SmbConfFromEnv bool
	DataDir        string
	AdminsPath     string
	AutomationPath string
	BackupsDir     string
	AdminLogPath   string
	SetupStatePath string
	TrustProxy     bool
}

var (
	appConfig  AppConfig
	adminLogMu sync.Mutex
)

func initConfig() {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = ":8888"
	} else if !strings.HasPrefix(port, ":") {
		port = ":" + port
	}

	smbEnv := strings.TrimSpace(os.Getenv("SMB_CONF"))
	smbPath := smbConfPath
	smbFromEnv := false
	if smbEnv != "" {
		smbPath = smbEnv
		smbFromEnv = true
	}

	dataDir := strings.TrimSpace(os.Getenv("DATA_DIR"))
	if dataDir == "" {
		dataDir = "."
	}
	if err := os.MkdirAll(dataDir, 0750); err != nil {
		log.Printf("Ошибка создания директории данных %s: %v", dataDir, err)
	}

	appConfig = AppConfig{
		Port:           port,
		SmbConfPath:    smbPath,
		SmbConfFromEnv: smbFromEnv,
		DataDir:        dataDir,
		AdminsPath:     filepath.Join(dataDir, "admins.json"),
		AutomationPath: filepath.Join(dataDir, "automation.json"),
		BackupsDir:     filepath.Join(dataDir, "backups"),
		AdminLogPath:   filepath.Join(dataDir, "admin_actions.log"),
		SetupStatePath: filepath.Join(dataDir, "setup.json"),
		TrustProxy:     strings.EqualFold(os.Getenv("TRUST_PROXY"), "true"),
	}

	adminsPath = appConfig.AdminsPath
	automationFile = appConfig.AutomationPath
}

// getSmbConfPath возвращает рабочий путь к smb.conf с учётом переменной окружения SMB_CONF
func getSmbConfPath() string {
	if appConfig.SmbConfFromEnv {
		return appConfig.SmbConfPath
	}
	if _, err := os.Stat(appConfig.SmbConfPath); os.IsNotExist(err) {
		return devSmbConfPath
	}
	return appConfig.SmbConfPath
}

// logAdminAction записывает действие администратора панели в лог-файл и стандартный лог
func logAdminAction(r *http.Request, action, details string) {
	user := "anonymous"
	if r != nil {
		if sess, ok := getCurrentSession(r); ok && sess.Username != "" {
			user = sess.Username
		}
	}
	ip := "-"
	if r != nil {
		ip = getClientIP(r)
	}
	line := fmt.Sprintf("%s | user=%s | ip=%s | action=%s | %s\n",
		time.Now().Format("2006-01-02 15:04:05"), user, ip, action, details)
	log.Print("[ADMIN] " + strings.TrimSpace(line))

	if appConfig.AdminLogPath == "" {
		return
	}
	adminLogMu.Lock()
	defer adminLogMu.Unlock()
	f, err := os.OpenFile(appConfig.AdminLogPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		log.Printf("Ошибка открытия журнала действий %s: %v", appConfig.AdminLogPath, err)
		return
	}
	defer f.Close()
	if _, err := f.WriteString(line); err != nil {
		log.Printf("Ошибка записи в журнал действий %s: %v", appConfig.AdminLogPath, err)
	}
}

