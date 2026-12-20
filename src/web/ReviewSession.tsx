import { Check, Eye, Frown, Laugh, Meh, PartyPopper, PlayCircle, Send, Smile, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, type QuizCard } from "./api";
import { formatTimestamp, useNav, youtubeUrl } from "./nav";

interface Grade {
  grade: "pass" | "close" | "fail";
  comment: string;
}

const RATINGS = [
  { value: 1, label: "分からない", icon: Frown },
  { value: 2, label: "自信ない", icon: Meh },
  { value: 3, label: "分かる", icon: Smile },
  { value: 4, label: "簡単", icon: Laugh },
];
const GRADE_LABEL: Record<Grade["grade"], string> = { pass: "合格", close: "惜しい", fail: "もう一歩" };

export function ReviewSession({ videoId }: { videoId?: string }) {
  const nav = useNav();
  const [cards, setCards] = useState<QuizCard[] | null>(null);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const path = videoId ? `/api/videos/${videoId}/cards` : "/api/review/today";
    apiGet<{ cards: QuizCard[] }>(path).then((r) => setCards(r.cards));
  }, [videoId]);

  if (!cards) return <div className="loading" />;
  const card = cards[index];
  return (
    <div className="session">
      <div className="progress" aria-label={`${Math.min(index + 1, cards.length)} / ${cards.length}`}>
        {cards.map((c, i) => (
          <i key={c.id} className={i < index ? "done" : i === index ? "now" : ""} />
        ))}
      </div>
      {card ? (
        <QuizView key={card.id} card={card} onRated={() => setIndex((i) => i + 1)} />
      ) : (
        <div className="finish">
          <PartyPopper size={56} strokeWidth={1.6} />
          <h1>{cards.length ? "おつかれさま" : "今日の問題はありません"}</h1>
          {cards.length > 0 && <p className="muted">{cards.length} 問</p>}
          <button type="button" className="btn primary" onClick={nav.back}>
            戻る
          </button>
        </div>
      )}
    </div>
  );
}

function QuizView({ card, onRated }: { card: QuizCard; onRated: () => void }) {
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
      setError(err instanceof ApiError && err.status === 503 ? "採点の設定がまだです" : "採点できませんでした");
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
      setError("記録できませんでした。もう一度押してください");
      setBusy(false);
    }
  }

  const correct = picked !== null && picked === card.answer;
  return (
    <div className="quiz">
      <span className="concept-chip">{card.conceptName}</span>
      <p className="question">{card.question}</p>

      {card.kind === "choice" && card.choices && (
        <div className="choices">
          {card.choices.map((c, i) => {
            const state = revealed ? (c === card.answer ? "right" : c === picked ? "wrong" : "") : "";
            return (
              <button
                type="button"
                key={c}
                className={`choice ${state}`}
                disabled={revealed}
                onClick={() => {
                  setPicked(c);
                  setRevealed(true);
                }}
              >
                <span className="key" aria-hidden="true">
                  {"ABCD"[i] ?? i + 1}
                </span>
                <span className="choice-t">{c}</span>
                {state === "right" && <Check size={18} />}
                {state === "wrong" && <X size={18} />}
              </button>
            );
          })}
        </div>
      )}

      {card.kind === "why" && !revealed && (
        <div className="why">
          <textarea rows={4} placeholder="自分の言葉で" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row-end">
            <button type="button" className="icon-btn" aria-label="答えを見る" onClick={() => setRevealed(true)}>
              <Eye size={20} />
            </button>
            <button type="button" className="btn primary" disabled={busy || !text.trim()} onClick={submitWhy}>
              <Send size={16} /> {busy ? "採点中" : "採点"}
            </button>
          </div>
        </div>
      )}

      {card.kind === "short" && !revealed && (
        <button type="button" className="btn ghost wide" onClick={() => setRevealed(true)}>
          <Eye size={18} /> 答え
        </button>
      )}

      {revealed && (
        <div className="answer">
          {grade && (
            <p className={`grade g-${grade.grade}`}>
              <b>{GRADE_LABEL[grade.grade]}</b> {grade.comment}
            </p>
          )}
          {card.kind !== "choice" && <p className="ans">{card.answer}</p>}
          <p className="muted">{card.explanation}</p>
          <div className="evidence">
            <button type="button" className="link" onClick={() => nav.push({ kind: "video", id: card.videoId })}>
              {card.videoTitle ?? "元の動画"}
            </button>
            {card.evidenceSeconds != null && (
              <a className="pill" href={youtubeUrl(card.videoId, card.evidenceSeconds)} target="_blank" rel="noreferrer">
                <PlayCircle size={14} /> {formatTimestamp(card.evidenceSeconds)}
              </a>
            )}
          </div>
          {error && <p className="error">{error}</p>}
          <div className="ratings">
            {RATINGS.map(({ value, label, icon: Icon }) => (
              <button type="button" key={value} className={`rating r${value}`} disabled={busy} onClick={() => rate(value)}>
                <Icon size={28} strokeWidth={1.8} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!revealed && error && <p className="error">{error}</p>}
    </div>
  );
}
