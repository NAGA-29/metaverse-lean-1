package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const (
	roomID        = "main"
	positionLimit = 1e6
	mb            = 1024 * 1024
)

type serverConfig struct {
	Port                    int
	Host                    string
	MaxAvatarPayloadBytes   int
	MaxAvatarFiles          int
	MaxAvatarFileBytes      int
	WebSocketMaxPayloadByte int64
}

type incomingMessage struct {
	Type      string         `json:"type"`
	Position  *position      `json:"position,omitempty"`
	RotationY float64        `json:"rotationY,omitempty"`
	Timestamp float64        `json:"timestamp,omitempty"`
	Avatar    *avatarPayload `json:"avatar,omitempty"`
}

type moveState struct {
	Position  position `json:"position"`
	RotationY float64  `json:"rotationY"`
	Timestamp float64  `json:"timestamp"`
}

type outgoingMessage map[string]any

func main() {
	loadEnvFile(".env")

	cfg := serverConfig{
		Port:                    envInt("PORT", 3001),
		Host:                    envString("HOST", "0.0.0.0"),
		MaxAvatarPayloadBytes:   envInt("MAX_AVATAR_PAYLOAD_MB", 32) * mb,
		MaxAvatarFiles:          envInt("MAX_AVATAR_FILES", 32),
		MaxAvatarFileBytes:      envInt("MAX_AVATAR_FILE_MB", 24) * mb,
		WebSocketMaxPayloadByte: int64(envInt("WEBSOCKET_MAX_PAYLOAD_MB", 33) * mb),
	}

	roomStore := newRooms()

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		handleWebSocket(w, r, cfg, roomStore)
	})

	addr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)
	log.Printf("WebSocket server listening on %s", addr)
	log.Printf("Connect other devices using ws://<this-machine-lan-ip>:%d", cfg.Port)

	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}

func handleWebSocket(w http.ResponseWriter, r *http.Request, cfg serverConfig, rooms *rooms) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// LAN内の学習用サーバーなので、Viteなど別Originからの接続を許可する。
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("websocket accept failed: %v", err)
		return
	}
	conn.SetReadLimit(cfg.WebSocketMaxPayloadByte)

	userID := newUserID()
	client := &client{conn: conn}
	rooms.addPlayer(roomID, userID, client)

	defer func() {
		rooms.removePlayer(roomID, userID)
		rooms.broadcastToAll(roomID, outgoingMessage{
			"type": "players",
			"data": rooms.playersData(roomID),
		})
		_ = conn.Close(websocket.StatusNormalClosure, "")
		log.Printf("Player disconnected: %s", userID)
	}()

	client.send(outgoingMessage{"type": "init", "userId": userID})
	rooms.broadcastToAll(roomID, outgoingMessage{
		"type": "players",
		"data": rooms.playersData(roomID),
	})

	for _, update := range rooms.avatarUpdates(roomID) {
		client.send(outgoingMessage{
			"type":          "avatar",
			"userId":        update.UserID,
			"avatar":        update.Avatar,
			"avatarVersion": update.AvatarVersion,
		})
	}

	log.Printf("Player connected: %s", userID)

	for {
		_, data, err := conn.Read(context.Background())
		if err != nil {
			if !isNormalClose(err) {
				log.Printf("WebSocket error for %s: %v", userID, err)
			}
			return
		}

		var msg incomingMessage
		if err := json.Unmarshal(data, &msg); err != nil {
			continue
		}

		switch msg.Type {
		case "move":
			sanitized, ok := sanitizeMoveMessage(msg)
			if !ok {
				log.Printf("Invalid move payload from %s", userID)
				continue
			}

			rooms.updatePlayer(roomID, userID, sanitized)
			rooms.broadcastToAll(roomID, outgoingMessage{
				"type": "players",
				"data": rooms.playersData(roomID),
			})
		case "avatar":
			sanitized, version, ok := sanitizeAvatarMessage(msg, cfg)
			if !ok {
				log.Printf("Invalid avatar payload from %s", userID)
				continue
			}

			rooms.updatePlayerAvatar(roomID, userID, sanitized, version)
			rooms.broadcastToAll(roomID, outgoingMessage{
				"type": "players",
				"data": rooms.playersData(roomID),
			})
			rooms.broadcastToAll(roomID, outgoingMessage{
				"type":          "avatar",
				"userId":        userID,
				"avatar":        sanitized,
				"avatarVersion": version,
			})
		}
	}
}

func sanitizeMoveMessage(msg incomingMessage) (moveState, bool) {
	if msg.Position == nil || !isFinitePosition(*msg.Position) {
		return moveState{}, false
	}
	if !isFinite(msg.RotationY) || !isFinite(msg.Timestamp) {
		return moveState{}, false
	}

	return moveState{
		Position:  *msg.Position,
		RotationY: msg.RotationY,
		Timestamp: msg.Timestamp,
	}, true
}

func sanitizeAvatarMessage(msg incomingMessage, cfg serverConfig) (avatarPayload, int64, bool) {
	if msg.Avatar == nil || msg.Avatar.Version != 1 || len(msg.Avatar.Files) == 0 {
		return avatarPayload{}, 0, false
	}

	payload, err := json.Marshal(msg.Avatar)
	if err != nil {
		return avatarPayload{}, 0, false
	}
	payloadBytes := len(payload)
	if payloadBytes > cfg.MaxAvatarPayloadBytes || len(msg.Avatar.Files) > cfg.MaxAvatarFiles {
		return avatarPayload{}, 0, false
	}

	files := make([]avatarFile, 0, len(msg.Avatar.Files))
	for _, file := range msg.Avatar.Files {
		if !isValidAvatarFile(file, cfg.MaxAvatarFileBytes) {
			return avatarPayload{}, 0, false
		}
		file.Type = truncate(file.Type, 100)
		files = append(files, file)
	}

	hasRootModel := false
	for _, file := range files {
		ext := strings.ToLower(file.Name[strings.LastIndex(file.Name, ".")+1:])
		if ext == "glb" || ext == "gltf" {
			hasRootModel = true
			break
		}
	}
	if !hasRootModel {
		return avatarPayload{}, 0, false
	}

	root := truncate(msg.Avatar.Root, 512)
	if root == "" {
		root = files[0].RelativePath
	}

	version := time.Now().UnixMilli()
	if isFinite(msg.Timestamp) {
		version = int64(msg.Timestamp)
	}

	return avatarPayload{
		Version:  1,
		Root:     root,
		Settings: avatarSettings{FlipForward: msg.Avatar.Settings.FlipForward},
		Files:    files,
	}, version, true
}

func isValidAvatarFile(file avatarFile, maxFileBytes int) bool {
	return file.Name != "" &&
		file.RelativePath != "" &&
		file.DataURL != "" &&
		strings.HasPrefix(file.DataURL, "data:") &&
		file.Size >= 0 &&
		file.Size <= float64(maxFileBytes) &&
		len(file.Name) <= 255 &&
		len(file.RelativePath) <= 512
}

func isFinitePosition(pos position) bool {
	return isFinite(pos.X) &&
		isFinite(pos.Y) &&
		isFinite(pos.Z) &&
		math.Abs(pos.X) <= positionLimit &&
		math.Abs(pos.Y) <= positionLimit &&
		math.Abs(pos.Z) <= positionLimit
}

func isFinite(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0)
}

func truncate(value string, max int) string {
	if len(value) <= max {
		return value
	}
	return value[:max]
}

func isNormalClose(err error) bool {
	return websocket.CloseStatus(err) == websocket.StatusNormalClosure ||
		websocket.CloseStatus(err) == websocket.StatusGoingAway ||
		errors.Is(err, context.Canceled)
}

func envString(key string, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func envInt(key string, fallback int) int {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(value)
	if err != nil {
		return fallback
	}
	return parsed
}

func loadEnvFile(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}

	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}

		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}

		key = strings.TrimSpace(key)
		value = strings.Trim(strings.TrimSpace(value), `"'`)
		if key != "" && os.Getenv(key) == "" {
			_ = os.Setenv(key, value)
		}
	}
}
