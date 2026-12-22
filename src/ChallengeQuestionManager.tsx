import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Category = { id: string; name: string; slug: string };
type ChallengeQuestion = { id: string; category_id: string | null; prompt: string; options: string[]; correct_option: number; explanation: string; is_active: boolean; created_at: string };

export function ChallengeQuestionManager({ client, categories }: { client: SupabaseClient; categories: Category[] }) {
  const [questions, setQuestions] = useState<ChallengeQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [optionsText, setOptionsText] = useState('');
  const [correctOption, setCorrectOption] = useState('1');
  const [explanation, setExplanation] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [message, setMessage] = useState('');
  const options = useMemo(() => optionsText.split(/\r?\n/).map(option => option.trim()).filter(Boolean), [optionsText]);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await client.from('daily_challenge_question_bank')
      .select('id,category_id,prompt,options,correct_option,explanation,is_active,created_at')
      .order('created_at', { ascending: false });
    if (error) setMessage(error.message);
    else setQuestions((data ?? []) as ChallengeQuestion[]);
    setLoading(false);
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const reset = () => { setEditing(null); setPrompt(''); setOptionsText(''); setCorrectOption('1'); setExplanation(''); setCategoryId(''); };
  const edit = (question: ChallengeQuestion) => {
    setEditing(question.id); setPrompt(question.prompt); setOptionsText(question.options.join('\n'));
    setCorrectOption(String(question.correct_option)); setExplanation(question.explanation); setCategoryId(question.category_id ?? '');
    setMessage('');
    document.querySelector('.admin-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanPrompt = prompt.trim(), cleanExplanation = explanation.trim(), answerIndex = Number(correctOption);
    if (cleanPrompt.length < 8 || cleanPrompt.length > 400) { setMessage('Question text must be between 8 and 400 characters.'); return; }
    if (options.length < 2 || options.length > 6) { setMessage('Add between 2 and 6 answer options, one per line.'); return; }
    if (!Number.isInteger(answerIndex) || answerIndex < 1 || answerIndex > options.length) { setMessage('Choose a valid correct answer.'); return; }
    if (cleanExplanation.length < 5 || cleanExplanation.length > 600) { setMessage('Explanation must be between 5 and 600 characters.'); return; }
    setSaving(true); setMessage('');
    const values = { prompt: cleanPrompt, options, correct_option: answerIndex, explanation: cleanExplanation, category_id: categoryId || null };
    const result = editing
      ? await client.from('daily_challenge_question_bank').update(values).eq('id', editing)
      : await client.from('daily_challenge_question_bank').insert(values);
    if (result.error) setMessage(result.error.message);
    else { setMessage(editing ? 'Question updated.' : 'Question added to the bank. It will be eligible for a future daily set.'); reset(); await load(); }
    setSaving(false);
  };

  const toggleActive = async (question: ChallengeQuestion) => {
    setSaving(true); setMessage('');
    const { error } = await client.from('daily_challenge_question_bank').update({ is_active: !question.is_active }).eq('id', question.id);
    if (error) setMessage(error.message); else { setMessage(question.is_active ? 'Question paused.' : 'Question activated.'); await load(); }
    setSaving(false);
  };

  const remove = async (question: ChallengeQuestion) => {
    if (!window.confirm('Delete this question from the bank? Existing daily challenges keep their saved question copy.')) return;
    setSaving(true); setMessage('');
    const { error } = await client.from('daily_challenge_question_bank').delete().eq('id', question.id);
    if (error) setMessage(error.message); else { setMessage('Question deleted from the bank.'); await load(); }
    setSaving(false);
  };

  const filtered = questions.filter(question => {
    const matchesSearch = `${question.prompt} ${question.explanation}`.toLowerCase().includes(search.toLowerCase());
    return matchesSearch && (filter === 'all' || (filter === 'active' ? question.is_active : !question.is_active));
  });
  const activeCount = questions.filter(question => question.is_active).length;

  return <div className="wrap challenge-admin">
    <div className="welcome"><div><small>DAILY LEARNING</small><h1>Challenge question bank</h1><p>Create and organize the questions available for daily challenges.</p></div><div className="spark">✦</div></div>
    <div className="summary challenge-summary"><div className="metric"><span>❔</span><div><strong>{questions.length}</strong><small>Total questions</small></div></div><div className="metric"><span>✓</span><div><strong>{activeCount}</strong><small>Available for daily sets</small></div></div><div className="metric"><span>☼</span><div><strong>10</strong><small>Questions per day by default</small></div></div></div>
    <div className="challenge-grid">
      <section className="queue challenge-form-card">
        <div className="queuehead"><div><small>{editing ? 'UPDATE QUESTION' : 'BUILD THE BANK'}</small><h2>{editing ? 'Edit question' : 'Add a question'}</h2></div></div>
        {message && <p className="notice">{message}</p>}
        <form className="challenge-form" onSubmit={event => void save(event)}>
          <label>Question<textarea required minLength={8} maxLength={400} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="Write a clear question for curious Explio users…" /></label>
          <label>Answer choices <span className="field-hint">One option per line (2–6 options)</span><textarea required value={optionsText} onChange={event => setOptionsText(event.target.value)} placeholder={'First answer\nSecond answer\nThird answer\nFourth answer'} /></label>
          <label>Correct answer<select value={correctOption} onChange={event => setCorrectOption(event.target.value)}>{options.map((option,index) => <option key={`${index}-${option}`} value={index+1}>{String.fromCharCode(65+index)} · {option}</option>)}</select></label>
          <label>Category<select value={categoryId} onChange={event => setCategoryId(event.target.value)}><option value="">General knowledge</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label>Answer explanation<textarea required minLength={5} maxLength={600} value={explanation} onChange={event => setExplanation(event.target.value)} placeholder="Explain why this answer is correct…" /></label>
          <div className="challenge-form-actions"><button className="approve" type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save question' : 'Add to question bank'}</button>{editing && <button className="change" type="button" disabled={saving} onClick={reset}>Cancel edit</button>}</div>
        </form>
      </section>
      <section className="queue challenge-list-card">
        <div className="queuehead"><div><small>QUESTION LIBRARY</small><h2>Manage questions</h2></div><span className="pill">{activeCount} active</span></div>
        <div className="challenge-list-tools"><input className="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search questions" /><select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="all">All questions</option><option value="active">Active</option><option value="inactive">Paused</option></select></div>
        {loading ? <div className="empty">Loading question bank…</div> : filtered.length === 0 ? <div className="empty">{questions.length ? 'No matching questions.' : 'No questions yet. Add the first one using the form.'}</div> : filtered.map(question => <article className="challenge-question" key={question.id}>
          <div className="subheading"><div><span className="pill">{categories.find(category => category.id === question.category_id)?.name ?? 'General knowledge'}</span></div><span className={question.is_active ? 'state challenge-active' : 'state'}>{question.is_active ? 'Active' : 'Paused'}</span></div>
          <h3>{question.prompt}</h3>
          <ol className="challenge-options">{question.options.map((option,index) => <li key={`${question.id}-${index}`} className={index+1===question.correct_option?'is-correct':''}><span>{String.fromCharCode(65+index)}</span>{option}{index+1===question.correct_option&&<b>Correct</b>}</li>)}</ol>
          <p className="challenge-explanation">{question.explanation}</p>
          <div className="review"><button className="change" disabled={saving} onClick={() => edit(question)}>Edit</button><button className={question.is_active?'change':'approve'} disabled={saving} onClick={() => void toggleActive(question)}>{question.is_active?'Pause':'Activate'}</button><button className="reject" disabled={saving} onClick={() => void remove(question)}>Delete</button></div>
        </article>)}
      </section>
    </div>
    <p className="challenge-note">Daily question sets are created once per date and shared by all players. Changes to the question bank apply to future sets; today’s published set stays fixed.</p>
  </div>;
}
