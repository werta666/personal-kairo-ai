package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kairo/backend/internal/store"
	"kairo/backend/internal/study"
)

func writeStudyErr(w http.ResponseWriter, err error) {
	if errors.Is(err, study.ErrModelNotConfigured) {
		writeErr(w, 400, err)
		return
	}
	if errors.Is(err, pgx.ErrNoRows) {
		writeErr(w, 404, fmt.Errorf("未找到对应学习记录"))
		return
	}
	msg := err.Error()
	if strings.Contains(msg, "不能为空") || strings.Contains(msg, "请先") || strings.Contains(msg, "invalid") {
		writeErr(w, 400, err)
		return
	}
	writeErr(w, 500, err)
}

func (d Deps) registerStudyRoutes(r chi.Router) {
	if d.Study == nil {
		return
	}
	r.Route("/study", func(r chi.Router) {
		r.Get("/topics", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Study.ListTopics(r.Context())
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, list)
		})

		r.Post("/topics", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Title     string   `json:"title"`
				Mode      string   `json:"mode"`
				ScopeText string   `json:"scope_text"`
				DocIDs    []string `json:"doc_ids"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			t, err := d.Study.CreateTopic(r.Context(), in.Title, in.Mode, in.ScopeText, in.DocIDs)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, t)
		})

		r.Put("/topics/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Title         *string            `json:"title"`
				Mode          *string            `json:"mode"`
				ScopeText     *string            `json:"scope_text"`
				DocIDs        *[]string          `json:"doc_ids"`
				KnowledgeTree *[]store.StudyNode `json:"knowledge_tree"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			t, err := d.Study.UpdateTopic(r.Context(), id, in.Title, in.Mode, in.ScopeText, in.DocIDs, in.KnowledgeTree)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, t)
		})

		r.Delete("/topics/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Study.DeleteTopic(r.Context(), id); err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		r.Post("/topics/{id}/upload", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := r.ParseMultipartForm(64 << 20); err != nil {
				writeErr(w, 400, err)
				return
			}
			file, header, err := r.FormFile("file")
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			defer file.Close()
			topic, doc, err := d.Study.UploadStudyDoc(r.Context(), id, header.Filename, file)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			d.Broadcast("vault.updated", doc)
			writeJSON(w, 200, map[string]any{"topic": topic, "document": doc})
		})

		r.Post("/topics/{id}/parse", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			topic, err := d.Study.ParseKnowledgeTree(r.Context(), id)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, topic)
		})

		r.Get("/topics/{id}/questions", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			list, err := d.Study.ListQuestions(r.Context(), id, r.URL.Query().Get("status"), r.URL.Query().Get("node_key"))
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, list)
		})

		r.Post("/topics/{id}/questions/generate", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				NodeKeys []string `json:"node_keys"`
				Count    int      `json:"count"`
				Mode     string   `json:"mode"`
				Pretest  bool     `json:"pretest"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			qs, err := d.Study.GenerateQuestions(r.Context(), id, in.NodeKeys, in.Count, in.Mode, in.Pretest)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, qs)
		})

		r.Post("/questions/{id}/answer", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				UserAnswer string `json:"user_answer"`
				Confidence int    `json:"confidence"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			res, err := d.Study.SubmitAnswer(r.Context(), id, in.UserAnswer, in.Confidence)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, res)
		})

		r.Delete("/questions/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Study.DeleteQuestion(r.Context(), id); err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		r.Get("/topics/{id}/probes", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var qid *uuid.UUID
			if rawQ := strings.TrimSpace(r.URL.Query().Get("question_id")); rawQ != "" {
				if u, pErr := uuid.Parse(rawQ); pErr == nil {
					qid = &u
				}
			}
			list, err := d.Study.ListProbes(r.Context(), id, qid)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, list)
		})

		r.Post("/questions/{id}/probe", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Style string `json:"style"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			res, err := d.Study.StartProbe(r.Context(), id, in.Style)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, res)
		})

		r.Post("/probes/{id}/reply", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Message string `json:"message"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			p, err := d.Study.ReplyProbe(r.Context(), id, in.Message)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, p)
		})

		r.Get("/topics/{id}/cards", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			dueOnly := r.URL.Query().Get("due_only") == "true"
			list, err := d.Study.ListCards(r.Context(), id, dueOnly)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, list)
		})

		r.Post("/topics/{id}/cards/generate", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				QuestionIDs []uuid.UUID `json:"question_ids"`
				NodeKeys    []string    `json:"node_keys"`
				Count       int         `json:"count"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			cards, err := d.Study.GenerateCards(r.Context(), id, in.QuestionIDs, in.NodeKeys, in.Count)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, cards)
		})

		r.Post("/topics/{id}/cards", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				NodeKey   string `json:"node_key"`
				CardType  string `json:"card_type"`
				Front     string `json:"front"`
				Back      string `json:"back"`
				Hint      string `json:"hint"`
				SourceRef string `json:"source_ref"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			c, err := d.Study.CreateManualCard(r.Context(), id, in.NodeKey, in.CardType, in.Front, in.Back, in.Hint, in.SourceRef)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, c)
		})

		r.Post("/cards/{id}/review", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Rating int `json:"rating"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			c, err := d.Study.ReviewCard(r.Context(), id, in.Rating)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, c)
		})

		r.Delete("/cards/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Study.DeleteCard(r.Context(), id); err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		r.Get("/topics/{id}/progress", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			rep, err := d.Study.GetProgress(r.Context(), id)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, rep)
		})

		r.Post("/topics/{id}/reminder", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				RemindTime string `json:"remind_time"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			ev, err := d.Study.ScheduleReviewReminder(r.Context(), id, in.RemindTime)
			if err != nil {
				writeStudyErr(w, err)
				return
			}
			writeJSON(w, 200, ev)
		})
	})
}
