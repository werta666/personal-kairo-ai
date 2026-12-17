package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

type SSEEventItem struct {
	Event string `json:"event"`
	Data  any    `json:"data"`
}

func handleSSE(w http.ResponseWriter, r *http.Request, subscribe func() (<-chan SSEEventItem, func())) {
	if subscribe == nil {
		writeErr(w, 503, fmt.Errorf("sse not configured"))
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	flusher, _ := w.(http.Flusher)

	ch, unsub := subscribe()
	defer unsub()

	_, _ = fmt.Fprintf(w, "event: connected\ndata: {\"ok\":true}\n\n")
	if flusher != nil {
		flusher.Flush()
	}

	hb := time.NewTicker(25 * time.Second)
	defer hb.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-hb.C:
			_, _ = fmt.Fprintf(w, ": ping\n\n")
			if flusher != nil {
				flusher.Flush()
			}
		case msg, ok := <-ch:
			if !ok {
				return
			}
			b, _ := json.Marshal(msg.Data)
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", msg.Event, b)
			if flusher != nil {
				flusher.Flush()
			}
		}
	}
}
