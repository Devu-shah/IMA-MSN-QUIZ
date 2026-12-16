import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Copy,
  Eye,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { QuestionWithKey, QuizEvent } from '../../../shared/types';
import { apiRequest } from '../../lib/api';

interface QuestionEditorSectionProps {
  quiz: QuizEvent;
  questions: QuestionWithKey[];
  onRefresh: () => Promise<void>;
  onFeedback: (type: 'success' | 'error', text: string) => void;
}

export function QuestionEditorSection({
  quiz,
  questions,
  onRefresh,
  onFeedback,
}: QuestionEditorSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [stem, setStem] = useState('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correctOptionIndex, setCorrectOptionIndex] = useState(0);
  const [explanation, setExplanation] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [marks, setMarks] = useState(String(quiz.config.scoring.defaultCorrectMarks));
  const [timerSeconds, setTimerSeconds] = useState(
    String(quiz.config.defaultQuestionTimerSeconds)
  );
  const [category, setCategory] = useState(quiz.category);
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);

  const resetForm = () => {
    setEditingId(null);
    setStem('');
    setOptions(['', '', '', '']);
    setCorrectOptionIndex(0);
    setExplanation('');
    setImageUrl('');
    setMarks(String(quiz.config.scoring.defaultCorrectMarks));
    setTimerSeconds(String(quiz.config.defaultQuestionTimerSeconds));
    setCategory(quiz.category);
  };

  const loadForEdit = (q: QuestionWithKey) => {
    setEditingId(q.id);
    setStem(q.stem);
    setOptions([...q.options]);
    setCorrectOptionIndex(q.correctOptionIndex);
    setExplanation(q.explanation);
    setImageUrl(q.imageUrl ?? '');
    setMarks(String(q.marks));
    setTimerSeconds(String(q.timerSeconds));
    setCategory(q.category ?? quiz.category);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        stem,
        options,
        correctOptionIndex,
        explanation,
        imageUrl: imageUrl.trim(),
        marks: Number(marks) || quiz.config.scoring.defaultCorrectMarks,
        timerSeconds: Number(timerSeconds) || quiz.config.defaultQuestionTimerSeconds,
        category,
      };
      if (editingId) {
        await apiRequest(`/api/qm/quizzes/${quiz.id}/questions/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
        onFeedback('success', 'Question and separated answer key updated.');
      } else {
        await apiRequest(`/api/qm/quizzes/${quiz.id}/questions`, {
          method: 'POST',
          body: payload,
        });
        onFeedback('success', 'Question added (answer key stored securely in answer_keys).');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to save question.');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (qId: string) => {
    try {
      await apiRequest(`/api/qm/quizzes/${quiz.id}/questions/${qId}/duplicate`, {
        method: 'POST',
      });
      onFeedback('success', 'Question duplicated.');
      await onRefresh();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Duplicate failed.');
    }
  };

  const handleDelete = async (qId: string) => {
    try {
      await apiRequest(`/api/qm/quizzes/${quiz.id}/questions/${qId}`, { method: 'DELETE' });
      if (editingId === qId) resetForm();
      onFeedback('success', 'Question deleted.');
      await onRefresh();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= questions.length) return;
    const ids = questions.map((q) => q.id);
    const tmp = ids[index];
    ids[index] = ids[target];
    ids[target] = tmp;
    try {
      await apiRequest(`/api/qm/quizzes/${quiz.id}/questions/reorder`, {
        method: 'POST',
        body: { questionIds: ids },
      });
      await onRefresh();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Reorder failed.');
    }
  };

  const handleSaveToBank = async (q: QuestionWithKey) => {
    try {
      await apiRequest('/api/qm/question-bank', {
        method: 'POST',
        body: {
          subject: quiz.category || 'Medical Sciences',
          category: q.category || 'General',
          stem: q.stem,
          options: q.options,
          correctOptionIndex: q.correctOptionIndex,
          explanation: q.explanation,
          imageUrl: q.imageUrl,
          defaultMarks: q.marks,
          defaultTimerSeconds: q.timerSeconds,
          isSharedWithCouncil: true,
        },
      });
      onFeedback('success', 'Saved question to the reusable Question Bank.');
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to save to Question Bank.');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
      {/* Editor Form */}
      <form
        onSubmit={handleSaveQuestion}
        className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4 self-start"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-slate-900">
            {editingId ? 'Edit MCQ Question' : 'Add New MCQ Question'}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div>
          <label htmlFor="q-stem" className="block text-xs font-semibold text-slate-700">
            Question Stem *
          </label>
          <textarea
            id="q-stem"
            required
            rows={3}
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            placeholder="Enter the clinical vignette or question stem..."
            className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm focus:border-teal-800 focus:outline-none"
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">
              Answer Options (Select the Correct Option) *
            </span>
            {options.length < 6 && (
              <button
                type="button"
                onClick={() => setOptions((prev) => [...prev, ''])}
                className="text-xs font-semibold text-teal-900 hover:underline"
              >
                + Add Option
              </button>
            )}
          </div>

          {options.map((opt, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="radio"
                name="correctOption"
                aria-label={`Mark Option ${String.fromCharCode(65 + idx)} as correct`}
                checked={correctOptionIndex === idx}
                onChange={() => setCorrectOptionIndex(idx)}
                className="h-4 w-4 text-teal-900"
              />
              <span className="w-5 font-mono text-xs font-semibold text-slate-500">
                {String.fromCharCode(65 + idx)}.
              </span>
              <input
                type="text"
                required
                aria-label={`Option ${String.fromCharCode(65 + idx)} text`}
                value={opt}
                onChange={(e) => {
                  const next = [...options];
                  next[idx] = e.target.value;
                  setOptions(next);
                }}
                placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm focus:border-teal-800 focus:outline-none"
              />
              {options.length > 2 && (
                <button
                  type="button"
                  aria-label={`Remove option ${String.fromCharCode(65 + idx)}`}
                  onClick={() => {
                    const next = options.filter((_, i) => i !== idx);
                    setOptions(next);
                    if (correctOptionIndex >= next.length) {
                      setCorrectOptionIndex(0);
                    }
                  }}
                  className="p-2 text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="q-marks" className="block text-xs font-semibold text-slate-700">
              Marks
            </label>
            <input
              id="q-marks"
              type="number"
              min={0.5}
              step={0.5}
              value={marks}
              onChange={(e) => setMarks(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
          </div>
          <div>
            <label htmlFor="q-timer" className="block text-xs font-semibold text-slate-700">
              Timer (seconds)
            </label>
            <input
              id="q-timer"
              type="number"
              min={10}
              max={600}
              value={timerSeconds}
              onChange={(e) => setTimerSeconds(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="q-image" className="block text-xs font-semibold text-slate-700">
            Optional Clinical Image URL (HTTPS or Google Drive)
          </label>
          <input
            id="q-image"
            type="url"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://..."
            className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-xs"
          />
        </div>

        <div>
          <label htmlFor="q-expl" className="block text-xs font-semibold text-slate-700">
            Answer Explanation (Stored in isolated answer_keys)
          </label>
          <textarea
            id="q-expl"
            rows={2}
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder="Shown only when authorized by the answer disclosure policy."
            className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-teal-900 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {saving ? 'Saving...' : editingId ? 'Update Question' : 'Add Question to Examination'}
        </button>
      </form>

      {/* Authored Questions List */}
      <div className="lg:col-span-3 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Examination Questions ({questions.length})
            </h3>
            <p className="text-xs text-slate-500">
              Answer keys are strictly separated from participant question payloads.
            </p>
          </div>
          {questions.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPreviewIdx(0);
                setPreviewOpen(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              Preview Exam
            </button>
          )}
        </div>

        {questions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
            No questions authored yet. Add your first MCQ using the editor or import from the
            Question Bank.
          </div>
        ) : (
          <div className="space-y-3">
            {questions.map((q, index) => (
              <article
                key={q.id}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      Q{index + 1} · {q.marks} marks · {q.timerSeconds}s
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{q.stem}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => void handleMove(index, -1)}
                      aria-label={`Move question ${index + 1} up`}
                      className="p-2 rounded hover:bg-slate-100 disabled:opacity-30"
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={index === questions.length - 1}
                      onClick={() => void handleMove(index, 1)}
                      aria-label={`Move question ${index + 1} down`}
                      className="p-2 rounded hover:bg-slate-100 disabled:opacity-30"
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-xs">
                  {q.options.map((opt, optIdx) => {
                    const isCorrect = optIdx === q.correctOptionIndex;
                    return (
                      <div
                        key={optIdx}
                        className={`rounded-md border px-2.5 py-2 ${
                          isCorrect
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-950 font-semibold'
                            : 'border-slate-200 bg-slate-50 text-slate-700'
                        }`}
                      >
                        <span className="font-mono mr-1.5">
                          {String.fromCharCode(65 + optIdx)}.
                        </span>
                        {opt}
                        {isCorrect && <span className="ml-2 text-[11px]">(Correct Key)</span>}
                      </div>
                    );
                  })}
                </div>

                {q.explanation && (
                  <p className="text-xs text-slate-600 bg-slate-50 rounded-md px-3 py-2">
                    <span className="font-semibold text-slate-800">Explanation:</span>{' '}
                    {q.explanation}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => loadForEdit(q)}
                    className="min-h-[34px] rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDuplicate(q.id)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveToBank(q)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-teal-900 hover:bg-teal-50"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Save to Bank
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(q.id)}
                    className="ml-auto inline-flex min-h-[34px] items-center gap-1 rounded-md border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Examination Preview Modal */}
      {previewOpen && questions[previewIdx] && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Examination preview"
        >
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs font-medium text-teal-900">Participant View Preview</p>
                <h3 className="font-display text-base font-bold text-slate-900">{quiz.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                aria-label="Close examination preview"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs font-mono text-slate-500">
                <span>
                  Question {previewIdx + 1} of {questions.length}
                </span>
                <span>
                  {questions[previewIdx].marks} marks · {questions[previewIdx].timerSeconds}s
                </span>
              </div>
              <p className="text-base font-semibold text-slate-900">
                {questions[previewIdx].stem}
              </p>
              {questions[previewIdx].imageUrl && (
                <img
                  src={questions[previewIdx].imageUrl}
                  alt="Clinical reference"
                  referrerPolicy="no-referrer"
                  className="max-h-56 rounded-lg border border-slate-200 object-contain"
                />
              )}
              <div className="space-y-2">
                {questions[previewIdx].options.map((opt, i) => (
                  <div
                    key={i}
                    className="min-h-[48px] flex items-center rounded-lg border border-slate-300 px-4 text-sm text-slate-800"
                  >
                    <span className="mr-3 font-mono font-semibold text-slate-500">
                      {String.fromCharCode(65 + i)}.
                    </span>
                    {opt}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={previewIdx === 0}
                onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))}
                className="min-h-[40px] rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={previewIdx >= questions.length - 1}
                onClick={() => setPreviewIdx((i) => Math.min(questions.length - 1, i + 1))}
                className="min-h-[40px] rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white disabled:opacity-40"
              >
                Next Question
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
