package main

import "testing"

func TestSanitizeMoveMessage(t *testing.T) {
	msg := incomingMessage{
		Type:      "move",
		Position:  &position{X: 1, Y: 2, Z: 3},
		RotationY: 0.5,
		Timestamp: 1700000000000,
	}

	move, ok := sanitizeMoveMessage(msg)
	if !ok {
		t.Fatal("expected valid move payload")
	}
	if move.Position.X != 1 || move.Position.Y != 2 || move.Position.Z != 3 {
		t.Fatalf("unexpected position: %#v", move.Position)
	}
}

func TestSanitizeMoveMessageRejectsOutOfRangePosition(t *testing.T) {
	msg := incomingMessage{
		Type:      "move",
		Position:  &position{X: positionLimit + 1, Y: 2, Z: 3},
		RotationY: 0.5,
		Timestamp: 1700000000000,
	}

	if _, ok := sanitizeMoveMessage(msg); ok {
		t.Fatal("expected out-of-range move payload to be rejected")
	}
}

func TestSanitizeAvatarMessage(t *testing.T) {
	cfg := serverConfig{
		MaxAvatarPayloadBytes: 1024 * 1024,
		MaxAvatarFiles:        4,
		MaxAvatarFileBytes:    1024 * 1024,
	}

	avatar, version, ok := sanitizeAvatarMessage(incomingMessage{
		Type:      "avatar",
		Timestamp: 1700000000000,
		Avatar: &avatarPayload{
			Version: 1,
			Root:    "avatar.glb",
			Settings: avatarSettings{
				FlipForward: true,
			},
			Files: []avatarFile{
				{
					Name:         "avatar.glb",
					RelativePath: "avatar.glb",
					Type:         "model/gltf-binary",
					Size:         12,
					DataURL:      "data:model/gltf-binary;base64,AAAA",
				},
			},
		},
	}, cfg)

	if !ok {
		t.Fatal("expected valid avatar payload")
	}
	if version != 1700000000000 {
		t.Fatalf("unexpected avatar version: %d", version)
	}
	if avatar.Root != "avatar.glb" || len(avatar.Files) != 1 {
		t.Fatalf("unexpected avatar payload: %#v", avatar)
	}
}

func TestSanitizeAvatarMessageRequiresModelFile(t *testing.T) {
	cfg := serverConfig{
		MaxAvatarPayloadBytes: 1024 * 1024,
		MaxAvatarFiles:        4,
		MaxAvatarFileBytes:    1024 * 1024,
	}

	_, _, ok := sanitizeAvatarMessage(incomingMessage{
		Type: "avatar",
		Avatar: &avatarPayload{
			Version: 1,
			Files: []avatarFile{
				{
					Name:         "texture.png",
					RelativePath: "texture.png",
					Type:         "image/png",
					Size:         12,
					DataURL:      "data:image/png;base64,AAAA",
				},
			},
		},
	}, cfg)

	if ok {
		t.Fatal("expected avatar without .glb/.gltf file to be rejected")
	}
}
