import { useEffect, useState } from "react";
import { ApiError, apiGet, apiPost } from "./api";
import { formatTimestamp, useNav, youtubeUrl } from "./nav";

interface Card {
  id: number;
  kind: "choice" | "short" | "why";
  question: string;
  choices: string[] | null;
  answer: string;
  explanation: string;
  evidenceSeconds: number | null;
  conceptName: string;
  videoId: string;
  videoTitle: string | null;
}

interface Grade {
  grade: "pass" | "close" | "fail";
  comment: string;
}

const RATINGS = [
  { value: 1, label: "分からない" },
  { value: 2, label: "自信ない" },
  { value: 3, label: "分かる" },
  { value: 4, label: "簡単" },
];
const GRADE_LABEL: Record<Grade["grade"], string> = { pass: "合格", close: "惜しい", fail: "不合格" };

export function ReviewView({ onDone }: { onDone: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    apiGet<{ cards: Card[] }>("/api/review/today").then((r) => setCards(r.cards));
  }, []);

  if (!cards) return <p className="muted">読み込み中…</p>;
  const card = cards[index];
  if (!card) {
    return (
      <section className="card center">
        <h2>今日の復習はおしまいです</h2>
        <p className="muted">{cards.length ? `${cards.length} 問に答えました。` : "今日出す問題はありません。"}</p>
        <button type="button" className="button" onClick={onDone}>
          戻る
        </button>
      </section>
    );
  }
  return (
    <QuizCard
      key={card.id}
      card={card}
      position={`${index + 1} / ${cards.length}`}
      onRated={() => setIndex((i) => i + 1)}
      onQuit={onDone}
    />
  );
}

function QuizCard({ card, position, onRated, onQuit }: { card: Card; position: string; onRated: () => void; onQuit: () => void }) {
  const nav = useNav();
  const [picked, setPicked] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [text, setText] = useState("");
  const [grade, setGrade] = useState<Grade | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitWhy() {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setGrade(await apiPost<Grade>(`/api/review/${card.id}/grade`, { answer: text }));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 503 ? "採点の設定がまだです。答えを見て自己評価してください。" : "採点できませんでした。答えを見て自己評価してください。");
    } finally {
      setRevealed(true);
      setBusy(false);
    }
  }

  async function rate(rating: number) {
    setBusy(true);
    try {
      await apiPost(`/api/review/${card.id}/answer`, {
        rating,
        answerText: card.kind === "choice" ? (picked ?? undefined) : text || undefined,
        grade: grade?.grade,
        gradeComment: grade?.comment,
      });
      onRated();
    } catch {
      setError("記録できませんでした。もう一度押してください。");
      setBusy(false);
    }
  }

  const correct = picked !== null && picked === card.answer;
  return (
    <section className="card quiz">
      <div className="row">
        <span className="muted">
          {position} · {card.conceptName}
        </span>
        <button type="button" className="link" onClick={onQuit}>
          やめる
        </button>
      </div>
      <p className="question">{card.question}</p>

      {card.kind === "choice" && card.choices && (
        <div className="choices">
          {card.choices.map((c) => (
            <button
              type="button"
              key={c}
              className={`choice ${revealed && c === card.answer ? "right" : ""} ${revealed && c === picked && !correct ? "wrong" : ""}`}
              disabled={revealed}
              onClick={() => {
                setPicked(c);
                setRevealed(true);
              }}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      {card.kind === "why" && !revealed && (
        <>
          <textarea rows={4} placeholder="自分の言葉で説明してみる" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="actions">
            <button type="button" className="button secondary inline" onClick={() => setRevealed(true)}>
              答えを見る
            </button>
            <button type="button" className="button small" disabled={busy || !text.trim()} onClick={submitWhy}>
              {busy ? "採点中…" : "採点してもらう"}
            </button>
          </div>
        </>
      )}

      {card.kind === "short" && !revealed && (
        <button type="button" className="button" onClick={() => setRevealed(true)}>
          答えを見る
        </button>
      )}

      {revealed && (
        <div className="answer">
          {card.kind === "choice" && <p className={correct ? "ok" : "error"}>{correct ? "正解" : "不正解"}</p>}
          {grade && (
            <p className={grade.grade === "pass" ? "ok" : grade.grade === "close" ? "warn" : "error"}>
              {GRADE_LABEL[grade.grade]}：{grade.comment}
            </p>
          )}
          {card.kind !== "choice" && <p>正解例：{card.answer}</p>}
          <p className="muted">{card.explanation}</p>
          <p className="muted">
            <button type="button" className="link inline" onClick={() => nav.openVideo(card.videoId)}>
              {card.videoTitle ?? "元の動画"}
            </button>
            {card.evidenceSeconds != null && (
              <>
                {" "}
                <a href={youtubeUrl(card.videoId, card.evidenceSeconds)} target="_blank" rel="noreferrer">
                  {formatTimestamp(card.evidenceSeconds)} あたりを聞き直す
                </a>
              </>
            )}
          </p>
          {error && <p className="error">{error}</p>}
          <div className="ratings">
            {RATINGS.map((r) => (
              <button type="button" key={r.value} className="rating" disabled={busy} onClick={() => rate(r.value)}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {!revealed && error && <p className="error">{error}</p>}
    </section>
  );
}
