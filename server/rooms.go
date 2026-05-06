package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/coder/websocket"
)

type position struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

type avatarSettings struct {
	FlipForward bool `json:"flipForward"`
}

type avatarFile struct {
	Name         string  `json:"name"`
	RelativePath string  `json:"relativePath"`
	Type         string  `json:"type"`
	Size         float64 `json:"size"`
	DataURL      string  `json:"dataUrl"`
}

type avatarPayload struct {
	Version  int            `json:"version"`
	Root     string         `json:"root"`
	Settings avatarSettings `json:"settings"`
	Files    []avatarFile   `json:"files"`
}

type player struct {
	Client        *client
	Position      position
	RotationY     float64
	Timestamp     float64
	Avatar        *avatarPayload
	AvatarVersion *int64
}

type playerSnapshot struct {
	Position      position `json:"position"`
	RotationY     float64  `json:"rotationY"`
	Timestamp     float64  `json:"timestamp"`
	AvatarVersion *int64   `json:"avatarVersion"`
}

type avatarUpdate struct {
	UserID        string
	Avatar        avatarPayload
	AvatarVersion int64
}

type rooms struct {
	mu    sync.RWMutex
	rooms map[string]map[string]*player
}

type client struct {
	conn *websocket.Conn
}

func newRooms() *rooms {
	return &rooms{
		rooms: make(map[string]map[string]*player),
	}
}

func (r *rooms) getRoomLocked(roomID string) map[string]*player {
	room, ok := r.rooms[roomID]
	if !ok {
		room = make(map[string]*player)
		r.rooms[roomID] = room
	}
	return room
}

func (r *rooms) addPlayer(roomID, userID string, c *client) {
	r.mu.Lock()
	defer r.mu.Unlock()

	room := r.getRoomLocked(roomID)
	now := float64(time.Now().UnixMilli())
	room[userID] = &player{
		Client:    c,
		Position:  position{X: 0, Y: 1, Z: 0},
		RotationY: 0,
		Timestamp: now,
	}
}

func (r *rooms) removePlayer(roomID, userID string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	room := r.getRoomLocked(roomID)
	delete(room, userID)
}

func (r *rooms) updatePlayer(roomID, userID string, data moveState) {
	if !isFinitePosition(data.Position) || !isFinite(data.RotationY) || !isFinite(data.Timestamp) {
		log.Printf("Ignored invalid player update for %s", userID)
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	room := r.getRoomLocked(roomID)
	if player, ok := room[userID]; ok {
		player.Position = data.Position
		player.RotationY = data.RotationY
		player.Timestamp = data.Timestamp
	}
}

func (r *rooms) updatePlayerAvatar(roomID, userID string, avatar avatarPayload, avatarVersion int64) {
	r.mu.Lock()
	defer r.mu.Unlock()

	room := r.getRoomLocked(roomID)
	if player, ok := room[userID]; ok {
		player.Avatar = &avatar
		player.AvatarVersion = &avatarVersion
	}
}

func (r *rooms) playersData(roomID string) map[string]playerSnapshot {
	r.mu.RLock()
	defer r.mu.RUnlock()

	room := r.rooms[roomID]
	data := make(map[string]playerSnapshot, len(room))
	for id, player := range room {
		data[id] = playerSnapshot{
			Position:      player.Position,
			RotationY:     player.RotationY,
			Timestamp:     player.Timestamp,
			AvatarVersion: player.AvatarVersion,
		}
	}
	return data
}

func (r *rooms) avatarUpdates(roomID string) []avatarUpdate {
	r.mu.RLock()
	defer r.mu.RUnlock()

	room := r.rooms[roomID]
	updates := make([]avatarUpdate, 0)
	for id, player := range room {
		if player.Avatar != nil && player.AvatarVersion != nil {
			updates = append(updates, avatarUpdate{
				UserID:        id,
				Avatar:        *player.Avatar,
				AvatarVersion: *player.AvatarVersion,
			})
		}
	}
	return updates
}

func (r *rooms) broadcastToAll(roomID string, message outgoingMessage) {
	payload, err := json.Marshal(message)
	if err != nil {
		log.Printf("broadcast marshal failed: %v", err)
		return
	}

	clients := r.clients(roomID)
	for _, client := range clients {
		client.write(payload)
	}
}

func (r *rooms) clients(roomID string) []*client {
	r.mu.RLock()
	defer r.mu.RUnlock()

	room := r.rooms[roomID]
	clients := make([]*client, 0, len(room))
	for _, player := range room {
		clients = append(clients, player.Client)
	}
	return clients
}

func (c *client) send(message outgoingMessage) {
	payload, err := json.Marshal(message)
	if err != nil {
		log.Printf("message marshal failed: %v", err)
		return
	}
	c.write(payload)
}

func (c *client) write(payload []byte) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := c.conn.Write(ctx, websocket.MessageText, payload); err != nil {
		log.Printf("websocket write failed: %v", err)
	}
}

func newUserID() string {
	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		return hex.EncodeToString([]byte(time.Now().Format(time.RFC3339Nano)))
	}

	random[6] = (random[6] & 0x0f) | 0x40
	random[8] = (random[8] & 0x3f) | 0x80

	return hex.EncodeToString(random[0:4]) + "-" +
		hex.EncodeToString(random[4:6]) + "-" +
		hex.EncodeToString(random[6:8]) + "-" +
		hex.EncodeToString(random[8:10]) + "-" +
		hex.EncodeToString(random[10:16])
}
