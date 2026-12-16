import React, { useCallback, useEffect, useState } from 'react';
import { Download, Import, Plus, Search, Trash2, Upload } from 'lucide-react';
import type { PaginatedResponse, QuestionBankItem } from '../../../shared/types';
import { apiRequest } from '../../lib/api';

interface QuestionBankSectionProps {
  activeQuizId: string | null;
  activeQuizTitle?: string;
  onImportedToQuiz: () => Promise<void>;
  onFeedback: (type: 'success' | 'error', text: string) => void;
}

export function QuestionBankSection({
  activeQuizId,
  activeQuizTitle,
  onImportedToQuiz,
  onFeedback,
}: QuestionBankSectionProps) {
  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Add to bank form
  const [showAdd, setShowAdd] = useState(false);
  const [subject, setSubject] = useState('Internal Medicine');
  const [category, setCategory] = useState('Clinical');
  const [stem, setStem] = useState('');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correctIdx, setCorrectIdx] = useState(0);
  const [explanation, setExplanation] = useState('');
  const [shared, setShared] = useState(true);

  // JSON Import
  const [showImportJson, setShowImportJson] = useState(false);
  const [jsonInput, setJsonInput] = useState('');

  const loadBank = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '25');
      if (search.trim()) params.set('search', search.trim());
      if (subjectFilter) params.set('subject', subjectFilter);
      const data = await apiRequest<PaginatedResponse<QuestionBankItem>>(
        `/api/qm/question-bank?${params.toString()}`
      );
      setItems(data.items);
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to load question bank.');
    } finally {
      setLoading(false);
    }
  }, [search, subjectFilter, onFeedback]);

  const handleLoadMore = async () => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '25');
      params.set('cursor', nextCursor);
      if (search.trim()) params.set('search', search.trim());
      if (subjectFilter) params.set('subject', subjectFilter);
      const data = await apiRequest<PaginatedResponse<QuestionBankItem>>(
        `/api/qm/question-bank?${params.toString()}`
      );
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const appended = data.items.filter((item) => !seen.has(item.id));
        return [...prev, ...appended];
      });
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to load more questions.');
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadBank();
  }, [loadBank]);

  const subjects = Array.from(
    new Set([...(subjectFilter ? [subjectFilter] : []), ...items.map((i) => i.subject)])
  ).sort();

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/qm/question-bank', {
        method: 'POST',
        body: {
          subject,
          category,
          stem,
          options,
          correctOptionIndex: correctIdx,
          explanation,
          isSharedWithCouncil: shared,
        },
      });
      setStem('');
      setOptions(['', '', '', '']);
      setExplanation('');
      setShowAdd(false);
      onFeedback('success', 'Question saved to Question Bank.');
      await loadBank();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to save bank item.');
    }
  };

  const handleImportSelectedToQuiz = async () => {
    if (!activeQuizId || selectedIds.length === 0) return;
    try {
      const res = await apiRequest<{ importedCount: number }>(
        `/api/qm/quizzes/${activeQuizId}/import-from-bank`,
        {
          method: 'POST',
          body: { bankItemIds: selectedIds },
        }
      );
      setSelectedIds([]);
      onFeedback(
        'success',
        `Imported ${res.importedCount} question(s) into "${activeQuizTitle ?? 'selected quiz'}".`
      );
      await onImportedToQuiz();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to import questions.');
    }
  };

  const handleExportJson = () => {
    const exportPayload = items.map(
      ({ subject: s, category: c, stem: st, options: o, correctOptionIndex, explanation: ex, defaultMarks, defaultTimerSeconds }) => ({
        subject: s,
        category: c,
        stem: st,
        options: o,
        correctOptionIndex,
        explanation: ex,
        defaultMarks,
        defaultTimerSeconds,
      })
    );
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'imamsn-2026-question-bank.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleBulkImportJson = async () => {
    try {
      const parsed = JSON.parse(jsonInput);
      if (!Array.isArray(parsed)) {
        onFeedback('error', 'JSON must be an array of question objects.');
        return;
      }
      const res = await apiRequest<{ importedCount: number }>('/api/qm/question-bank/import', {
        method: 'POST',
        body: { items: parsed },
      });
      setJsonInput('');
      setShowImportJson(false);
      onFeedback('success', `Imported ${res.importedCount} question(s) into Question Bank.`);
      await loadBank();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Invalid JSON import format.');
    }
  };

  const handleDeleteBankItem = async (id: string) => {
    try {
      await apiRequest(`/api/qm/question-bank/${id}`, { method: 'DELETE' });
      onFeedback('success', 'Removed item from Question Bank.');
      await loadBank();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search question bank"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search stem, subject, category..."
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm"
            />
          </div>
          <select
            aria-label="Filter bank by subject"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
          >
            <option value="">All Subjects</option>
            {subjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-teal-900 px-3.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Bank Question
          </button>
          <button
            type="button"
            onClick={() => setShowImportJson((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import JSON
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={handleExportJson}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export JSON
          </button>
        </div>
      </div>

      {showAdd && (
        <form
          onSubmit={handleCreateItem}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
        >
          <h4 className="font-display text-sm font-semibold text-slate-900">
            New Reusable Question Bank Entry
          </h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject (e.g., Pharmacology)"
              className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              type="text"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category (e.g., Clinical)"
              className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
            />
          </div>
          <textarea
            required
            rows={2}
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            placeholder="Question stem..."
            className="w-full rounded-lg border border-slate-300 p-3 text-sm"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="bankCorrect"
                  checked={correctIdx === idx}
                  onChange={() => setCorrectIdx(idx)}
                />
                <input
                  type="text"
                  required
                  value={opt}
                  onChange={(e) => {
                    const next = [...options];
                    next[idx] = e.target.value;
                    setOptions(next);
                  }}
                  placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                  className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-sm"
                />
              </div>
            ))}
          </div>
          <input
            type="text"
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder="Optional explanation"
            className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
          />
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => setShared(e.target.checked)}
              />
              Share with other Council Quiz Masters
            </label>
            <button
              type="submit"
              className="min-h-[40px] rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white"
            >
              Save to Bank
            </button>
          </div>
        </form>
      )}

      {showImportJson && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h4 className="font-display text-sm font-semibold text-slate-900">
            Bulk JSON Import
          </h4>
          <p className="text-xs text-slate-600">
            Paste a JSON array of objects with{' '}
            <code>stem, options, correctOptionIndex, subject, category, explanation</code>.
          </p>
          <textarea
            rows={4}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder='[{"subject":"Anatomy","category":"Prelims","stem":"...","options":["A","B","C","D"],"correctOptionIndex":0}]'
            className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
          />
          <button
            type="button"
            onClick={() => void handleBulkImportJson()}
            className="min-h-[40px] rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white"
          >
            Import Questions
          </button>
        </div>
      )}

      {activeQuizId && selectedIds.length > 0 && (
        <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs text-teal-950">
          <span className="font-semibold">
            {selectedIds.length} bank question(s) selected for import into "{activeQuizTitle}"
          </span>
          <button
            type="button"
            onClick={() => void handleImportSelectedToQuiz()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-900 px-3.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Import className="h-3.5 w-3.5" aria-hidden="true" />
            Add Selected to Quiz
          </button>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-500">Loading question bank...</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
          No questions in the reusable Question Bank yet. Save questions from any quiz or add new
          items above.
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => {
            const checked = selectedIds.includes(item.id);
            return (
              <div
                key={item.id}
                className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                {activeQuizId && (
                  <input
                    type="checkbox"
                    aria-label={`Select bank question ${item.stem.slice(0, 30)}`}
                    checked={checked}
                    onChange={() =>
                      setSelectedIds((prev) =>
                        prev.includes(item.id)
                          ? prev.filter((id) => id !== item.id)
                          : [...prev, item.id]
                      )
                    }
                    className="mt-1 h-4 w-4 text-teal-900"
                  />
                )}
                <div className="flex-1 space-y-1">
                  <div className="text-xs text-slate-500">
                    <span className="font-semibold text-slate-700">{item.subject}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{item.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Owner: {item.ownerName}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{item.isSharedWithCouncil ? 'Shared' : 'Private'}</span>
                  </div>
                  <p className="text-sm font-medium text-slate-900">{item.stem}</p>
                  <p className="text-xs text-emerald-800">
                    Key: {String.fromCharCode(65 + item.correctOptionIndex)}.{' '}
                    {item.options[item.correctOptionIndex]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteBankItem(item.id)}
                  aria-label="Delete bank item"
                  className="p-2 text-slate-400 hover:text-red-700"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            );
          })}
          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {loadingMore ? 'Loading more...' : 'Load More Questions'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
