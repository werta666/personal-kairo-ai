package app

import (
	"testing"

	"kairo/backend/internal/api"
	"kairo/backend/internal/eino"
)

func TestBroadcastPreservesInteractionUnderDeltaFlood(t *testing.T) {
	a := &App{
		subs: make(map[chan api.SSEEventItem]struct{}),
	}
	ch, unsub := a.Subscribe()
	defer unsub()

	for i := 0; i < 600; i++ {
		a.Broadcast("session.live", map[string]any{
			"session_id": "s1",
			"event":      eino.StreamEvent{Type: "delta", Content: "chunk"},
		})
	}
	a.Broadcast("interaction.required", map[string]string{"id": "inter-1"})

	foundInteraction := false
	for len(ch) > 0 {
		ev := <-ch
		if ev.Event == "interaction.required" {
			foundInteraction = true
		}
	}
	if !foundInteraction {
		t.Fatalf("expected interaction.required to be preserved under session.live delta flood")
	}
}
