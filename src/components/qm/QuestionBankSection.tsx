import React, { useCallback, useEffect, useState } from 'react';
import { Download, Import, Plus, Search, Trash2, Upload } from 'lucide-react';
import type { QuestionBankItem } from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import {
  createQuestionBankItem,
  deleteQuestionBankItem,
  importBankItemsToQuiz,
  importQuestionBankItems,
  listQuestionBankPage,
} from '../../services/quizCatalogService';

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
  const { user } = useAuth();
  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [subject, setSubject] = useState('Internal Medicine');
  const [category, setCategory] = useState('Clinical');
  const [stem, setStem] = useState('');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correctIdx, setCorrectIdx] = useState(0);
  const [explanation, setExplanation] = useState('');
  const [shared, setShared] = useState(true);

  const [showImportJson, setShowImportJson] = useState(false);
  const [jsonInput, setJsonInput] = useState('');

  const loadBank = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const data = await listQuestionBankPage(
        {
          limit: 25,
          search: search.trim() || undefined,
          subject: subjectFilter || undefined,
        },
        user
      );
      setItems(data.items);
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Failed to load question bank.');
    } finally {
      setLoading(false);
    }
  }, [search, subjectFilter, onFeedback, user]);

  const handleLoadMore = async () => {
    if (!hasMore || !nextCursor || loadingMore || !user) return;
    setLoadingMore(true);
    try {
      const data = await listQuestionBankPage(
        {
          limit: 25,
          cursor: nextCursor,
          search: search.trim() || undefined,
          subject: subjectFilter || undefined,
        },
        user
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
    if (!user) return;
    try {
      await createQuestionBankItem(
        {
          subject,
          category,
          stem,
          options,
          correctOptionIndex: correctIdx,
          explanation,
          isSharedWithCouncil: shared,
        },
        user
      );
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
    if (!activeQuizId || selectedIds.length === 0 || !user) return;
    try {
      const res = await importBankItemsToQuiz(activeQuizId, selectedIds, user);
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
      ({
        subject: s,
        category: c,
        stem: st,
        options: o,
        correctOptionIndex,
        explanation: ex,
        defaultMarks,
        defaultTimerSeconds,
      }) => ({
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
    if (!user) return;
    try {
      const parsed = JSON.parse(jsonInput);
      if (!Array.isArray(parsed)) {
        onFeedback('error', 'JSON must be an array of question objects.');
        return;
      }
      const res = await importQuestionBankItems(parsed, user);
      setJsonInput('');
      setShowImportJson(false);
      onFeedback('success', `Imported ${res.importedCount} question(s) into Question Bank.`);
      await loadBank();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Invalid JSON import format.');
    }
  };

  const handleDeleteBankItem = async (id: string) => {
    if (!user) return;
    try {
      await deleteQuestionBankItem(id, user);
      onFeedback('success', 'Removed item from Question Bank.');
      await loadBank();
    } catch (err) {
      onFeedback('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6870] dark:text-[#75838A]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search question bank"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search stem, subject, category..."
              className="w-full min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] pl-9 pr-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
            />
          </div>
          <select
            aria-label="Filter bank by subject"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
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
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-3.5 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] transition-colors"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Bank Question
          </button>
          <button
            type="button"
            onClick={() => setShowImportJson((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] transition-colors"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import JSON
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={handleExportJson}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-40 transition-colors"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export JSON
          </button>
        </div>
      </div>

      {showAdd && (
        <form
          onSubmit={handleCreateItem}
          className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 space-y-3 shadow-sm"
        >
          <h4 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
            New Reusable Question Bank Entry
          </h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject (e.g., Pharmacology)"
              className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
            />
            <input
              type="text"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category (e.g., Clinical)"
              className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
            />
          </div>
          <textarea
            required
            rows={2}
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            placeholder="Question stem..."
            className="w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="bankCorrect"
                  checked={correctIdx === idx}
                  onChange={() => setCorrectIdx(idx)}
                  className="accent-[#B9D96B]"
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
                  className="flex-1 min-h-[38px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-2.5 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
                />
              </div>
            ))}
          </div>
          <input
            type="text"
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder="Optional explanation"
            className="w-full min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
          />
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 text-xs text-[#111B20] dark:text-[#E8E8DE] cursor-pointer">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => setShared(e.target.checked)}
                className="accent-[#0F766E] dark:accent-[#66D6CB]"
              />
              Share with other Council Quiz Masters
            </label>
            <button
              type="submit"
              className="min-h-[40px] rounded-sm bg-[#B9D96B] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] transition-colors"
            >
              Save to Bank
            </button>
          </div>
        </form>
      )}

      {showImportJson && (
        <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 space-y-3 shadow-sm">
          <h4 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
            Bulk JSON Import
          </h4>
          <p className="text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
            Paste a JSON array of objects with{' '}
            <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">
              stem, options, correctOptionIndex, subject, category, explanation
            </code>
            .
          </p>
          <textarea
            rows={4}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder='[{"subject":"Anatomy","category":"Prelims","stem":"...","options":["A","B","C","D"],"correctOptionIndex":0}]'
            className="w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-3 font-mono text-xs text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleBulkImportJson()}
            className="min-h-[40px] rounded-sm bg-[#B9D96B] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] transition-colors"
          >
            Import Questions
          </button>
        </div>
      )}

      {activeQuizId && selectedIds.length > 0 && (
        <div className="flex items-center justify-between rounded-sm border border-[#0F766E]/45 dark:border-[#66D6CB]/50 bg-white dark:bg-[#172329] px-4 py-3 text-xs text-[#111B20] dark:text-[#E8E8DE] shadow-sm">
          <span className="font-semibold">
            {selectedIds.length} bank question(s) selected for import into "{activeQuizTitle}"
          </span>
          <button
            type="button"
            onClick={() => void handleImportSelectedToQuiz()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-3.5 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] transition-colors"
          >
            <Import className="h-3.5 w-3.5" aria-hidden="true" />
            Add Selected to Quiz
          </button>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[#5A6870] dark:text-[#75838A]">Loading question bank...</p>
      ) : items.length === 0 ? (
        <div className="rounded-sm border border-dashed border-[#111B20]/20 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] p-10 text-center text-sm text-[#5A6870] dark:text-[#75838A]">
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
                className="flex items-start gap-3 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-4 shadow-sm"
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
                    className="mt-1 h-4 w-4 accent-[#B9D96B]"
                  />
                )}
                <div className="flex-1 space-y-1">
                  <div className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                    <span className="font-semibold text-[#0F766E] dark:text-[#66D6CB]">{item.subject}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{item.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Owner: {item.ownerName}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{item.isSharedWithCouncil ? 'Shared' : 'Private'}</span>
                  </div>
                  <p className="text-sm font-medium text-[#111B20] dark:text-[#E8E8DE]">{item.stem}</p>
                  <p className="text-xs font-mono font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                    Key: {String.fromCharCode(65 + item.correctOptionIndex)}.{' '}
                    {item.options[item.correctOptionIndex]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteBankItem(item.id)}
                  aria-label="Delete bank item"
                  className="p-2 text-[#5A6870] dark:text-[#75838A] hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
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
                className="min-h-[38px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] px-5 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-60 transition-colors"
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
