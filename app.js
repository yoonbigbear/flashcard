// 복습 간격(일): box 0~5. 높을수록 오래 간격을 둔다.
const INTERVALS = [0, 1, 3, 7, 14, 30];
const DAY = 24 * 60 * 60 * 1000;
const NOTE_CLEAR_STREAK = 2;   // 오답노트에서 연속 N번 맞히면 졸업
const QUIZ_LENGTH = 10;
const MATCH_PAIRS = 6;

const $view = document.getElementById('view');
const $title = document.getElementById('title');
const $back = document.getElementById('backBtn');
const $toast = document.getElementById('toast');

// DOM 헬퍼: h('div', {class:'x', onclick: fn}, '텍스트', child...)
// 텍스트는 항상 textNode로 넣으므로 사용자 입력이 HTML로 해석되지 않는다.
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(c));
  }
  return el;
}

// 네이티브 append() 는 null 을 "null" 글자로, 배열을 통째로 문자열로 바꾼다. h() 처럼 걸러서 붙인다.
const appendAll = (parent, ...kids) => parent.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
// replaceChildren 도 마찬가지로 null 을 "null" 글자로 바꾸므로 걸러서 바꾼다.
const replaceAll = (parent, ...kids) => parent.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));

function toast(msg) {
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $toast.hidden = true; }, 2000);
}

// 게스트(소유자가 아닌 사람)는 카드를 보고 학습만 할 수 있고, 추가/수정/삭제는 못 한다.
// 실제 차단은 firestore.rules 가 하고, 여기서는 쓸 수 없는 버튼을 숨긴다.
const isReadOnly = () => !!(window.Sync && window.Sync.state.readOnly);

const shuffle = arr => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const unique = arr => [...new Set(arr)];

// '꼭 외울 것' 모음: 모든 덱에서 별표한 카드를 모아 보여주는 가상 덱. 카드는 원래 덱에 그대로 있다.
const STARRED = '__starred__';
const STARRED_NAME = '★ 꼭 외울 것';
// '전체 덱' 모음: 모든 덱의 카드를 한데 모아 학습·퀴즈·매칭을 하는 가상 덱.
const ALL = '__all__';
const ALL_NAME = '전체 덱';
// '수정 필요' 모음: 학습·퀴즈 중 내용이 틀렸거나 고쳐야 한다고 표시한 카드를 모아 보여주는 가상 덱.
const FLAGGED = '__flagged__';
const FLAGGED_NAME = '🚩 수정 필요';
const isVirtualDeck = id => id === STARRED || id === ALL || id === FLAGGED;
async function deckCards(deckId) {
  if (!isVirtualDeck(deckId)) return Store.listCards(deckId);
  const [cards, decks] = await Promise.all([Store.listAllCards(), Store.listDecks()]);
  const ids = new Set(decks.map(d => d.id));
  return cards.filter(c => (deckId === ALL || (deckId === FLAGGED ? c.flag : c.star)) && !c.script && ids.has(c.deckId));
}
const toggleStar = card => applyPatch(card, { star: !card.star });
const starLabel = card => (card.star ? '★ 꼭 외울 것' : '☆ 꼭 외우기');
// 학습·퀴즈 중 카드 아래에 띄우는 별표 토글 버튼 (게스트·스크립트 줄은 없음)
function starButton(card, hidden) {
  if (isReadOnly() || card.script || card.virtual) return null;
  const btn = h('button', {
    class: 'related-btn', hidden,
    onclick: async () => { await toggleStar(card); btn.textContent = starLabel(card); }
  }, starLabel(card));
  return btn;
}

const toggleFlag = card => applyPatch(card, { flag: !card.flag });
const flagLabel = card => (card.flag ? '🚩 수정 필요 (해제)' : '🏳 수정 필요 표시');
// 학습·퀴즈 중 카드 아래에 띄우는 '수정 필요' 토글 버튼 (게스트·스크립트 줄은 없음)
function flagButton(card, hidden) {
  if (isReadOnly() || card.script || card.virtual) return null;
  const btn = h('button', {
    class: 'related-btn', hidden,
    onclick: async () => { await toggleFlag(card); btn.textContent = flagLabel(card); toast(card.flag ? '수정 필요로 표시했어요' : '표시를 해제했어요'); }
  }, flagLabel(card));
  return btn;
}

const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); };

// ---------- 빈칸(cloze) 문장 ----------
// 문장 안에서 {{단어}} 로 빈칸을 지정한다.
const CLOZE_RE = /\{\{(.+?)\}\}/g;
const clozeAnswers = text => [...text.matchAll(CLOZE_RE)].map(m => m[1].trim());

// reveal: 모든 빈칸을 정답으로 표시. focus: 해당 번호만 빈칸, 나머지는 정답 표시.
function clozeNodes(text, reveal, focus = null) {
  const nodes = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(CLOZE_RE)) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const show = reveal || (focus !== null && i !== focus);
    nodes.push(h('span', { class: show ? 'answer' : 'blank' }, show ? m[1].trim() : '＿＿＿'));
    last = m.index + m[0].length;
    i++;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

// 앞/뒤 한 쌍으로 다루는 카드 (4지선다 보기, 매칭 게임에 쓸 수 있다)
const isPairCard = c => c.type === 'basic' || c.type === 'sentence' || c.type === 'kanji';

// 문장 카드의 발음 줄 (일본어 발음 / 한국어 발음). 비어 있으면 생략.
function pronNodes(card) {
  return [['일본어', card.pronJa], ['한국어', card.pronKo]]
    .filter(([, v]) => v)
    .map(([label, v]) => h('div', { class: 'pron' }, h('span', { class: 'pron-label' }, label), v));
}

// 예시 문장 (있을 때만). 문장 카드와 같은 형식({front, back, pronJa, pronKo})으로 card.examples 에 담고,
// 하나마다 따로 보여준다. 검색·의미 분석용으로는 글로 합친 card.example 을 쓴다.
const exampleList = card => card.examples || [];
const exampleText = list => list.map(e => [e.front, e.back, e.pronJa, e.pronKo].filter(Boolean).join(' / ')).join('\n\n');
const exampleNode = card => {
  const list = exampleList(card);
  return list.length ? list.map(e => h('div', { class: 'example' },
    h('div', null, e.front), e.back ? h('div', null, e.back) : null, pronNodes(e))) : null;
};

// 문장 문제: 문장 카드와, 다른 카드에 달린 예시 문장(뜻이 있는 것만)을 한데 모은다.
// 예시는 카드가 아니라서 복습 일정 없이 임시 문장 카드(virtual)로 바꿔 쓴다.
function sentenceItems(cards) {
  const items = [];
  for (const c of cards) {
    if (c.script) continue;
    if (c.type === 'sentence') {
      items.push({ card: c, dir: 'r' });
    } else {
      for (const e of exampleList(c)) {
        if (!e.front || !e.back) continue;
        const v = { type: 'sentence', virtual: true, parent: c, front: e.front, back: e.back,
          pronJa: e.pronJa || '', pronKo: e.pronKo || '', tags: c.tags, examples: [] };
        items.push({ card: v, dir: 'r' });
      }
    }
  }
  return items;
}

// 카드 한 면의 내용. dir: 'f'(앞→뒤) | 'r'(뒤→앞)
function faceNodes(card, dir, flipped) {
  if (card.type === 'kanji') return kanjiFaceNodes(card, flipped);
  if (card.type === 'sentence') {
    const q = dir === 'r' ? card.back : card.front;
    return flipped
      ? [h('div', { class: 'q-small' }, q), h('div', null, dir === 'r' ? card.front : card.back), pronNodes(card), kanjiGlossNode(card)]
      : [h('div', null, q)];
  }
  if (card.type === 'cloze') {
    return flipped
      ? [h('div', null, clozeNodes(card.front, true)),
         card.back ? h('div', { class: 'q-small' }, card.back) : null,
         exampleNode(card),
         kanjiGlossNode(card)]
      : [h('div', null, clozeNodes(card.front, false))];
  }
  const q = dir === 'r' ? card.back : card.front;
  const a = dir === 'r' ? card.front : card.back;
  return flipped
    ? [h('div', { class: 'q-small' }, q), h('div', null, a),
       card.talk ? talkNodes(card) : card.vocab ? pronNodes(card) : null,
       exampleNode(card), kanjiGlossNode(card)]
    : [h('div', null, q)];
}

// ---------- 복습 일정 / 오답노트 ----------
// 오늘 복습할 (카드, 방향) 목록
function dueItems(cards) {
  const end = endOfToday();
  const items = [];
  for (const c of cards) {
    if (c.script) continue; // 대화 스크립트 줄은 따로 연습한다
    if (isNewKanji(c) || isNewVocab(c)) continue; // 아직 배우지 않은 한자·JLPT 단어는 학습에서 조금씩 꺼낸다
    if (c.due <= end) items.push({ card: c, dir: 'f' });
    if ((c.type === 'sentence' || (c.type === 'basic' && c.reverse)) && c.rdue <= end) items.push({ card: c, dir: 'r' });
  }
  return items;
}

const wrongPatch = card => ({ wrong: card.wrong + 1, note: true, streak: 0 });

// 오답노트에 있는 카드를 맞히면 연속 정답을 세고, 기준을 넘으면 노트에서 뺀다.
function correctNotePatch(card) {
  if (!card.note) return {};
  const streak = card.streak + 1;
  return streak >= NOTE_CLEAR_STREAK ? { streak: 0, note: false } : { streak };
}

// 일반 학습의 평가 결과 → 저장할 변경값
function ratePatch(card, dir, result) {
  const bk = dir === 'r' ? 'rbox' : 'box';
  const dk = dir === 'r' ? 'rdue' : 'due';
  if (result === 'again') {
    return { ...wrongPatch(card), [bk]: 0, [dk]: Date.now() };
  }
  if (result === 'hard') {
    return { [dk]: Date.now() + DAY };
  }
  const box = Math.min(card[bk] + 1, INTERVALS.length - 1);
  return { ...correctNotePatch(card), [bk]: box, [dk]: Date.now() + INTERVALS[box] * DAY };
}

// 오답노트 복습: 복습 일정은 건드리지 않고 노트 상태만 갱신한다.
function noteRatePatch(card, dir, result) {
  if (result === 'again') return wrongPatch(card);
  if (result === 'good') return correctNotePatch(card);
  return {};
}

async function applyPatch(card, patch) {
  if (!Object.keys(patch).length) return;
  Object.assign(card, patch);
  await Store.updateCard(card.id, patch);
}

// ---------- 라우팅 ----------
let nav = { tab: 'decks', deckId: null, mode: null, tag: null, scriptId: null };
let formMemo = { type: 'basic', tags: [], reverse: false }; // 연속 입력 시 유지할 값

function go(next) {
  nav = { tab: 'decks', deckId: null, mode: null, tag: null, scriptId: null, ...next };
  render();
}

document.querySelectorAll('.tabbar button').forEach(b => {
  b.addEventListener('click', () => go({ tab: b.dataset.tab }));
});

async function render() {
  // 게스트는 오답노트를 쓰지 않는다.
  if (isReadOnly() && nav.tab === 'note') nav = { tab: 'decks', deckId: null, mode: null, tag: null, scriptId: null };
  document.querySelectorAll('.tabbar button').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === nav.tab);
    if (b.dataset.tab === 'note') b.hidden = isReadOnly();
  });
  $view.replaceChildren();
  $view.scrollTop = 0;

  if (nav.tab === 'settings') return renderSettings();
  if (nav.tab === 'search') return renderSearch();
  if (nav.tab === 'note') return nav.mode === 'study' ? renderNoteStudy() : renderNote();
  if (nav.deckId) {
    if (nav.mode === 'study') return renderStudy(nav.deckId);
    if (nav.mode === 'random') return renderRandom(nav.deckId);
    if (nav.mode === 'quiz') return renderQuiz(nav.deckId);
    if (nav.mode === 'sentence') return renderSentence(nav.deckId);
    if (nav.mode === 'match') return renderMatch(nav.deckId);
    if (nav.mode === 'script') return renderScriptPractice(nav.deckId, nav.scriptId);
    if (KANJI_MODE_TITLES[nav.mode]) return renderKanjiPractice(nav.deckId, nav.mode);
    return renderDeck(nav.deckId);
  }
  return renderDecks();
}

function setHeader(title, backTo) {
  $title.textContent = title;
  $back.hidden = !backTo;
  $back.onclick = backTo ? () => go(backTo) : null;
}

// ---------- 덱 목록 ----------
async function renderDecks() {
  setHeader('내 덱');
  const decks = await Store.listDecks();
  const list = h('div', { class: 'list' });

  const all = await deckCards(ALL);
  if (decks.length > 1 && all.length) {
    const due = dueItems(all).length;
    list.append(h('button', { class: 'deck-item', onclick: () => go({ deckId: ALL }) },
      h('div', { class: 'deck-name' }, ALL_NAME),
      h('div', { class: 'deck-meta' }, `덱 ${decks.length}개 · 카드 ${all.length}장`,
        due > 0 ? h('span', { class: 'badge' }, `복습 ${due}`) : null)));
  }

  const starred = await deckCards(STARRED);
  if (starred.length) {
    const due = dueItems(starred).length;
    list.append(h('button', { class: 'deck-item', onclick: () => go({ deckId: STARRED }) },
      h('div', { class: 'deck-name' }, STARRED_NAME),
      h('div', { class: 'deck-meta' }, `카드 ${starred.length}장`,
        due > 0 ? h('span', { class: 'badge' }, `복습 ${due}`) : null)));
  }

  const flagged = await deckCards(FLAGGED);
  if (flagged.length) {
    list.append(h('button', { class: 'deck-item', onclick: () => go({ deckId: FLAGGED }) },
      h('div', { class: 'deck-name' }, FLAGGED_NAME),
      h('div', { class: 'deck-meta' }, `고칠 카드 ${flagged.length}장`)));
  }

  for (const deck of decks) {
    const cards = await Store.listCards(deck.id);
    const due = dueItems(cards).length;
    const scriptDeck = isScriptDeck(deck, cards);
    list.append(h('button', { class: 'deck-item', onclick: () => go({ deckId: deck.id }) },
      h('div', { class: 'deck-name' }, deck.name),
      h('div', { class: 'deck-meta' },
        scriptDeck ? `대화 스크립트 · ${cards.length}줄`
          : isTalkDeck(deck) ? `대화 질문 ${cards.length}개`
          : isKanjiDeck(deck) ? `한자 ${cards.length}자 · 배운 한자 ${cards.filter(c => !isNewKanji(c)).length}자`
          : cards.some(isNewVocab) ? `카드 ${cards.length}장 · 새 단어 ${cards.filter(isNewVocab).length}개`
          : `카드 ${cards.length}장`,
        due > 0 ? h('span', { class: 'badge' }, `복습 ${due}`) : null)));
  }

  if (!decks.length) {
    list.append(h('p', { class: 'empty' }, isReadOnly()
      ? '아직 덱이 없어요.'
      : '아직 덱이 없어요.\n아래 + 버튼으로 첫 덱을 만들어 보세요.'));
  }
  $view.append(list);

  if (isReadOnly()) return;
  $view.append(h('button', {
    class: 'fab', 'aria-label': '덱 추가',
    onclick: () => newDeckDialog()
  }, '+'));
}

// 덱 종류: 일반 카드 덱 / 대화 스크립트 덱 / 한자 덱(kanji.js) / 대화 질문 덱(talk.js) / 가타카나 단어 덱(katakana.js).
// JLPT 문법·문장 덱(jlpt.js)은 미리 채운 일반 카드 덱이다.
// 스크립트 기능은 스크립트 덱에서만 나온다.
const isScriptDeck = (deck, cards) => deck.kind === 'script' || cards.some(c => c.script);

function newDeckDialog() {
  const name = h('input', { type: 'text', class: 'text-input', placeholder: '덱 이름' });
  const kind = h('select', { 'aria-label': '덱 종류' },
    h('option', { value: 'cards' }, '일반 카드 덱 (앞/뒤, 빈칸, 퀴즈)'),
    h('option', { value: 'script' }, '대화 스크립트 덱 (대화문 빈칸 채우기)'),
    h('option', { value: 'kanji' }, '한자 덱 (일본어 상용한자, 급수별)'),
    h('option', { value: 'jgrammar' }, 'JLPT 문법 덱 (급수별 문법 + 예문)'),
    h('option', { value: 'jsentence' }, 'JLPT 문장 덱 (급수별 어휘 예문)'),
    h('option', { value: 'vocab' }, 'JLPT 단어 덱 (N5~N3, 급수별)'),
    h('option', { value: 'katakana' }, '가타카나 단어 덱 (외래어 읽기 + 원어)'),
    h('option', { value: 'talk' }, '대화 질문 덱 (일본어 + 영어, 보이스룸용)'));
  // 한자 덱은 급수를 고르면 그 급수의 한자가 미리 채워진다. 이름을 비워 두면 '한자 N5' 처럼 붙인다.
  const level = h('select', { 'aria-label': '한자 급수', hidden: true },
    KANJI_LEVELS.map(([value, label]) => h('option', { value }, label)));
  // JLPT 단어 덱도 급수를 고르면 그 급수의 단어가 미리 채워진다. 이름은 '단어 N5' 처럼 붙인다.
  const vocabLevel = h('select', { 'aria-label': '단어 급수', hidden: true },
    VOCAB_LEVELS.map(([value, label]) => h('option', { value }, label)));
  const kanjiName = () => (level.value ? `한자 ${level.value}` : '');
  // 가타카나 단어 덱(katakana.js)은 세트(JLPT 급수·게임 용어·특수 표기)를 골라 채운다.
  const kataSet = h('select', { 'aria-label': '가타카나 세트', hidden: true },
    KATAKANA_SETS.map(([value, label]) => h('option', { value }, label)));
  // 대화 질문 덱은 기본 질문(주제별 질문·맞장구)을 채우거나 빈 덱으로 시작한다.
  const talkFill = h('select', { 'aria-label': '대화 질문 채우기', hidden: true },
    h('option', { value: '1' }, '기본 질문 55개 채우기 (주제별)'),
    h('option', { value: '' }, '빈 덱 (직접 적기)'));
  // JLPT 문법·문장 덱(jlpt.js)도 급수를 고르면 그 급수의 카드가 미리 채워진다.
  const jlptLevel = h('select', { 'aria-label': 'JLPT 급수', hidden: true },
    JLPT_LEVELS.map(value => h('option', { value }, `JLPT ${value}`)));
  const jlptName = () => `${JLPT_KINDS[kind.value].name} ${jlptLevel.value}`;
  const vocabName = () => (vocabLevel.value ? `단어 ${vocabLevel.value}` : '');
  const presetName = () => (kind.value === 'kanji' ? kanjiName() : kind.value === 'vocab' ? vocabName()
    : kind.value === 'talk' ? '대화 질문'
    : kind.value === 'katakana' ? katakanaName(kataSet.value)
    : JLPT_KINDS[kind.value] ? jlptName() : '');
  const syncKind = () => {
    level.hidden = kind.value !== 'kanji';
    vocabLevel.hidden = kind.value !== 'vocab';
    jlptLevel.hidden = !JLPT_KINDS[kind.value];
    talkFill.hidden = kind.value !== 'talk';
    kataSet.hidden = kind.value !== 'katakana';
    name.placeholder = presetName() || '덱 이름';
  };
  kind.addEventListener('change', syncKind);
  level.addEventListener('change', syncKind);
  vocabLevel.addEventListener('change', syncKind);
  jlptLevel.addEventListener('change', syncKind);
  kataSet.addEventListener('change', syncKind);

  let busy = false;
  const create = async () => {
    if (busy) return;
    const isKanji = kind.value === 'kanji';
    const isJlpt = !!JLPT_KINDS[kind.value];
    const isVocab = kind.value === 'vocab';
    const isTalk = kind.value === 'talk';
    const isKata = kind.value === 'katakana';
    const n = name.value.trim() || presetName();
    if (!n) return toast('덱 이름을 입력하세요');
    busy = true;
    let deck;
    try {
      if (isKanji && level.value) toast('한자를 채우는 중…');
      if (isJlpt) toast('카드를 채우는 중…');
      if (isVocab && vocabLevel.value) toast('단어를 채우는 중…');
      if (isTalk && talkFill.value) toast('질문을 채우는 중…');
      if (isKata) toast('단어를 채우는 중…');
      deck = isKanji ? await createKanjiDeck(n, level.value)
        : isJlpt ? await createJlptDeck(n, kind.value, jlptLevel.value)
        : isVocab ? await createVocabDeck(n, vocabLevel.value)
        : isTalk ? await createTalkDeck(n, !!talkFill.value)
        : isKata ? await createKatakanaDeck(n, kataSet.value)
        : await Store.addDeck(n, kind.value === 'script' ? 'script' : undefined);
    } catch (e) {
      busy = false;
      return toast('목록을 불러오지 못했어요. 인터넷 연결을 확인하세요.');
    }
    dlg.close();
    go({ deckId: deck.id });
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) create(); });

  const dlg = h('dialog', { class: 'dialog' },
    h('h2', null, '새 덱'),
    h('div', { class: 'card-fields' }, name, kind, level, vocabLevel, jlptLevel, talkFill, kataSet),
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => dlg.close() }, '취소'),
      h('button', { type: 'button', class: 'primary', onclick: create }, '만들기')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  name.focus();
}

// ---------- 카드 입력 폼 (추가/수정 공용) ----------
function cardForm(card) {
  const c = card || { type: 'basic', front: '', back: '', tags: [], reverse: false };

  const type = h('select', { 'aria-label': '카드 종류' },
    h('option', { value: 'basic' }, '기본 카드 (앞/뒤)'),
    h('option', { value: 'cloze' }, '빈칸 문장'),
    h('option', { value: 'sentence' }, '문장 (뜻 + 발음)'));
  type.value = c.type;

  const front = h('textarea', { rows: '2' });
  front.value = c.front;
  const back = h('textarea', { rows: '2' });
  back.value = c.back;

  const blankBtn = h('button', {
    type: 'button',
    onmousedown: e => e.preventDefault(), // 텍스트 선택이 풀리지 않게
    onclick: () => {
      const s = front.selectionStart, e = front.selectionEnd;
      if (s === e) return toast('빈칸으로 만들 부분을 먼저 선택하세요');
      const v = front.value;
      front.value = `${v.slice(0, s)}{{${v.slice(s, e)}}}${v.slice(e)}`;
      front.focus();
    }
  }, '선택한 부분을 빈칸으로');

  // 대화 스크립트의 줄은 한글 발음 칸이 있고, 앞/뒤 형태로만 쓴다.
  const isLine = !!c.script;
  const read = h('input', { type: 'text', class: 'text-input', placeholder: '한글 발음 (예: 아리가토 고자이마스)' });
  read.value = c.read || '';
  // 영상이 연결된 스크립트의 줄은 재생 시작 시간도 고칠 수 있다.
  const hasVideo = isLine && !!c.video;
  const start = h('input', { type: 'text', class: 'text-input', placeholder: '재생 시작 시간 (예: 1:23)' });
  start.value = Number.isFinite(c.start) ? JP.formatTime(c.start) : '';

  const pronJa = h('input', { type: 'text', class: 'text-input', placeholder: '일본어 발음 (선택, 예: こんにちは)' });
  pronJa.value = c.pronJa || '';
  const pronKo = h('input', { type: 'text', class: 'text-input', placeholder: '한국어 발음 (선택, 예: 곤니치와)' });
  pronKo.value = c.pronKo || '';
  // 대화 질문 카드(talk.js): 앞 한국어, 뒤 일본어에 영어 칸이 더 있다.
  const isTalk = !!c.talk;
  const en = h('input', { type: 'text', class: 'text-input', lang: 'en', placeholder: '영어 (예: What are your hobbies?)' });
  en.value = c.en || '';

  // 예시 문장: 문장 카드와 같은 형식(문장 / 뜻 / 발음)으로, 필요한 만큼 늘릴 수 있다.
  const exampleRows = h('div', { class: 'example-rows' });
  const exampleInputs = [];
  const addExample = (e = {}) => {
    const ef = h('textarea', { rows: '2', placeholder: '예시 문장' });
    const eb = h('textarea', { rows: '2', placeholder: '뜻 (문장 문제에 나오려면 필요)' });
    const ej = h('input', { type: 'text', class: 'text-input', placeholder: '일본어 발음 (선택)' });
    const ek = h('input', { type: 'text', class: 'text-input', placeholder: '한국어 발음 (선택)' });
    ef.value = e.front || ''; eb.value = e.back || ''; ej.value = e.pronJa || ''; ek.value = e.pronKo || '';
    const item = { ef, eb, ej, ek };
    const del = h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': '예시 문장 삭제',
      onclick: () => {
        if (exampleInputs.length === 1) { ef.value = eb.value = ej.value = ek.value = ''; return; }
        exampleInputs.splice(exampleInputs.indexOf(item), 1);
        row.remove();
      }
    }, '✕');
    const row = h('div', { class: 'example-row' }, h('div', { class: 'example-parts' }, ef, eb, ej, ek), del);
    exampleInputs.push(item);
    exampleRows.append(row);
    return ef;
  };
  const initialExamples = exampleList(c);
  (initialExamples.length ? initialExamples : [{}]).forEach(addExample);
  const example = h('div', { class: 'example-field' }, exampleRows,
    h('button', { type: 'button', onclick: () => addExample().focus() }, '+ 예시 문장 추가'));

  const tags = h('input', { type: 'text', class: 'text-input', placeholder: '태그 (쉼표로 구분, 예: 명사, 시험)' });
  tags.value = c.tags.join(', ');

  const rev = h('input', { type: 'checkbox' });
  rev.checked = c.reverse;
  const revLabel = h('label', { class: 'check' }, rev, '양방향 (뒤→앞도 복습)');

  const starCheck = h('input', { type: 'checkbox' });
  starCheck.checked = !!c.star;
  const starRow = h('label', { class: 'check' }, starCheck, '★ 꼭 외울 것');

  const flagCheck = h('input', { type: 'checkbox' });
  flagCheck.checked = !!c.flag;
  const flagRow = h('label', { class: 'check' }, flagCheck, '🚩 수정 필요');

  function sync() {
    const cloze = type.value === 'cloze';
    const sentence = type.value === 'sentence';
    front.placeholder = cloze ? '문장 (빈칸은 {{단어}} 로 표시)' : sentence ? '문장' : '앞면 (질문)';
    back.placeholder = cloze ? '메모 / 뜻 (선택)' : sentence ? '뜻 (답)' : '뒷면 (답)';
    blankBtn.hidden = !cloze;
    revLabel.hidden = cloze || sentence;
    pronJa.hidden = !(sentence || c.vocab);
    pronKo.hidden = !sentence;
    example.hidden = sentence;
    en.hidden = !isTalk;
    if (isTalk) {
      front.placeholder = '한국어 (하고 싶은 말, 예: 취미가 뭐예요?)';
      back.placeholder = '일본어 (예: 趣味は何ですか？)';
      pronJa.placeholder = '일본어 읽기 (선택, 와로 읽는 は 앞에 | — 예: しゅみ|は なんですか？)';
      pronKo.placeholder = '한국어 발음 (비우면 읽기로 채움)';
      type.hidden = true; blankBtn.hidden = true; example.hidden = true;
      pronJa.hidden = pronKo.hidden = false;
    }
  }
  type.addEventListener('change', sync);
  sync();
  if (isLine) { type.hidden = true; blankBtn.hidden = true; revLabel.hidden = true; pronJa.hidden = pronKo.hidden = true; example.hidden = true; starRow.hidden = true; flagRow.hidden = true; }

  return {
    el: h('div', { class: 'card-fields' }, type, front, blankBtn, back, en, pronJa, pronKo, example, isLine ? read : null, hasVideo ? start : null, tags, revLabel, starRow, flagRow),
    front,
    // 검증에 실패하면 null
    get() {
      const isCloze = !isTalk && type.value === 'cloze';
      const isSentence = !isTalk && type.value === 'sentence';
      const f = front.value.trim(), b = back.value.trim();
      if (isTalk && !b && !en.value.trim()) { toast('일본어나 영어 중 하나는 입력하세요'); return null; }
      if (!f) { toast('내용을 입력하세요'); return null; }
      if (isCloze && !clozeAnswers(f).length) { toast('{{단어}} 형태로 빈칸을 하나 이상 지정하세요'); return null; }
      if (!isCloze && !b && !isLine && !isTalk) { toast('앞면과 뒷면을 모두 입력하세요'); return null; }
      const exampleValues = isLine || isSentence || isTalk ? [] : exampleInputs
        .map(x => ({ front: x.ef.value.trim(), back: x.eb.value.trim(), pronJa: x.ej.value.trim(), pronKo: x.ek.value.trim() }))
        .filter(e => e.front || e.back);
      if (exampleValues.some(e => !e.front)) { toast('예시 문장의 문장 칸이 비었어요'); return null; }
      const startSec = hasVideo ? JP.parseTime(start.value) : null;
      if (Number.isNaN(startSec)) { toast('시간은 1:23 처럼 적어 주세요'); return null; }
      if (isTalk) {
        const ja = pronJa.value.trim();
        return {
          type: 'basic', talk: true, front: f, back: b, en: en.value.trim(),
          tags: unique(tags.value.split(/[,，]/).map(t => t.trim()).filter(Boolean)),
          reverse: rev.checked, pronJa: jlptReading(ja), pronKo: pronKo.value.trim() || talkKo(ja),
          star: starCheck.checked, flag: flagCheck.checked, examples: [], example: ''
        };
      }
      return {
        type: type.value,
        front: f,
        back: b,
        tags: unique(tags.value.split(/[,，]/).map(t => t.trim()).filter(Boolean)),
        reverse: !isCloze && !isSentence && rev.checked,
        pronJa: isSentence || c.vocab ? pronJa.value.trim() : '',
        pronKo: isSentence ? pronKo.value.trim() : '',
        ...(isLine ? {} : { star: starCheck.checked, flag: flagCheck.checked }),
        examples: exampleValues,
        example: exampleText(exampleValues),
        ...(isLine ? { read: read.value.trim() } : {}),
        ...(hasVideo ? { start: startSec } : {})
      };
    }
  };
}

function editCard(card, onDone) {
  const form = card.type === 'kanji' ? kanjiForm(card) : cardForm(card);
  const dlg = h('dialog', { class: 'dialog' },
    h('h2', null, '카드 수정'),
    form.el,
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => dlg.close() }, '취소'),
      h('button', {
        type: 'button', class: 'primary',
        onclick: async () => {
          const v = form.get();
          if (!v) return;
          // 스크립트 줄의 원문이 바뀌면 빈칸 후보(단어 분리)도 다시 만든다.
          if (card.script && v.front !== card.front) v.tokens = await JP.analyzeAsync(v.front);
          await Store.updateCard(card.id, v);
          dlg.close();
          onDone();
        }
      }, '저장')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// ---------- 덱 상세 ----------
async function renderDeck(deckId) {
  const decks = await Store.listDecks();
  const deck = deckId === STARRED ? { id: STARRED, name: STARRED_NAME }
    : deckId === ALL ? { id: ALL, name: ALL_NAME }
    : deckId === FLAGGED ? { id: FLAGGED, name: FLAGGED_NAME }
    : decks.find(d => d.id === deckId);
  if (!deck) return go({});
  const deckNames = isVirtualDeck(deckId) ? new Map(decks.map(d => [d.id, d.name])) : null;
  setHeader(deck.name, {});

  // 대화 스크립트의 줄은 스크립트 영역에서 따로 다루고, 일반 카드 목록·학습에서는 뺀다.
  const everything = await deckCards(deckId);
  const lineCards = everything.filter(c => c.script);
  const cards = everything.filter(c => !c.script).sort((a, b) => b.created - a.created);
  const tag = nav.tag;
  const scoped = tag ? cards.filter(c => c.tags.includes(tag)) : cards;
  const due = dueItems(scoped);
  const freshVocab = newVocabItems(scoped);
  const basicCount = scoped.filter(isPairCard).length;
  const allTags = unique(cards.flatMap(c => c.tags)).sort();

  // 대화 스크립트 덱: 스크립트 목록과 연습만 있고 일반 학습·카드 입력은 없다.
  if (!isVirtualDeck(deckId) && isScriptDeck(deck, everything)) {
    $view.append(scriptSection(deckId, lineCards));
    if (!isReadOnly()) $view.append(deckManageRow(deck, everything.length));
    return;
  }

  // 한자 덱: 진도·한자 전용 연습이 있는 화면을 따로 그린다.
  if (!isVirtualDeck(deckId) && isKanjiDeck(deck)) return renderKanjiDeck(deck, everything);

  // 태그 필터
  if (allTags.length) {
    const chip = (label, value) => h('button', {
      class: 'chip' + (tag === value ? ' active' : ''),
      onclick: () => go({ deckId, tag: value })
    }, label);
    $view.append(h('div', { class: 'chips' }, chip('전체', null), allTags.map(t => chip(t, t))));
  }

  // 학습 시작 + 추가 모드
  $view.append(
    h('button', {
      class: 'primary big', disabled: due.length + freshVocab.length === 0,
      onclick: () => go({ deckId, tag, mode: 'study' })
    }, freshVocab.length ? `학습 시작 (복습 ${due.length} · 새 단어 ${freshVocab.length})`
      : due.length ? `학습 시작 (${due.length}장)` : '오늘 복습할 카드가 없어요'),
    h('div', { class: 'row' },
      h('button', {
        disabled: scoped.length < 2,
        onclick: () => go({ deckId, tag, mode: 'quiz' })
      }, '4지선다'),
      h('button', {
        disabled: basicCount < 2,
        onclick: () => go({ deckId, tag, mode: 'match' })
      }, '매칭 게임'),
      allTags.length ? h('button', { onclick: () => tagStudyDialog(deckId, cards) }, '태그별 학습') : null),
    h('button', {
      disabled: scoped.length === 0,
      onclick: () => go({ deckId, tag, mode: 'random' })
    }, `전체 무작위 (${scoped.length}장)`),
    h('button', {
      disabled: sentenceItems(scoped).length === 0,
      onclick: () => go({ deckId, tag, mode: 'sentence' })
    }, `문장 문제 (${sentenceItems(scoped).length})`));

  // JLPT 문법·문장 덱: 데이터에 새로 추가된 카드가 있으면 채워 넣는 버튼을 보여 준다.
  if (!isReadOnly() && !isVirtualDeck(deckId) && cards.length >= JLPT_MATCH_MIN) {
    const slot = h('div');
    $view.append(slot);
    jlptMissing(cards).then(found => {
      const n = found.reduce((a, f) => a + f.cards.length, 0);
      if (!n || !slot.isConnected) return;
      const what = found.map(f => `${f.level} ${f.unit} ${f.cards.length}개`).join(', ');
      slot.append(h('button', {
        class: 'big',
        onclick: async e => {
          e.currentTarget.disabled = true;
          await Store.addCards(deckId, found.flatMap(f => f.cards));
          toast(`새 카드 ${n}장을 추가했어요`);
          render();
        }
      }, `📥 새로 추가된 JLPT 카드 채우기 (${what})`),
      h('p', { class: 'hint' }, '이미 있는 카드와 학습 기록은 그대로 두고 새 카드만 더해요.'));
    }).catch(() => {});
  }

  // 카드 추가 폼 (게스트는 숨김, 모음 덱에서는 추가하지 않는다)
  if (!isReadOnly() && !isVirtualDeck(deckId)) {
    const form = cardForm(isTalkDeck(deck)
      ? { type: 'basic', talk: true, front: '', back: '', tags: formMemo.tags, reverse: false }
      : { type: formMemo.type, front: '', back: '', tags: formMemo.tags, reverse: formMemo.reverse });
    const addBtn = h('button', {
      type: 'button', class: 'primary',
      onclick: async () => {
        const v = form.get();
        if (!v) return;
        await Store.addCard(deckId, v);
        formMemo = { type: v.type, tags: v.tags, reverse: v.reverse };
        toast('추가됨');
        await render();
        $view.querySelector('.card-form textarea')?.focus();
      }
    }, '카드 추가');
    $view.append(h('div', { class: 'card-form' }, form.el, addBtn));
  }

  // 검색 + 목록
  const listEl = h('div', { class: 'list' });
  const search = h('input', { type: 'search', placeholder: '카드 검색 (내용, 태그)', class: 'search' });
  const paint = () => {
    listEl.replaceChildren();
    const shown = Search.filter(scoped, search.value);
    for (const c of shown) listEl.append(cardRow(c, deckNames && h('span', { class: 'tag' }, deckNames.get(c.deckId))));
    if (!shown.length) {
      listEl.append(h('p', { class: 'empty' }, scoped.length ? '검색 결과가 없어요.'
        : deckId === STARRED ? '별표한 카드가 없어요.' : deckId === FLAGGED ? '수정이 필요한 카드가 없어요.' : isReadOnly() ? '카드가 없어요.' : '카드를 추가해 보세요.'));
    }
  };
  search.addEventListener('input', paint);
  $view.append(search, listEl);
  paint();

  // 덱 관리 (게스트는 숨김, 모음 덱은 이름 변경·삭제 없음)
  if (!isReadOnly() && !isVirtualDeck(deckId)) $view.append(deckManageRow(deck, everything.length));
}

// 태그를 골라 그 태그의 카드만 학습한다. (덱 화면의 태그 칩으로 걸러 둔 것과 같은 학습)
function tagStudyDialog(deckId, cards) {
  const tags = unique(cards.flatMap(c => c.tags)).sort();
  const dlg = h('dialog', { class: 'dialog' },
    h('h2', null, '태그별 학습'),
    h('div', { class: 'list' }, tags.map(t => {
      const scoped = cards.filter(c => c.tags.includes(t));
      const due = dueItems(scoped).length;
      return h('button', {
        type: 'button', class: 'related-item', disabled: due === 0,
        onclick: () => { dlg.close(); go({ deckId, tag: t, mode: 'study' }); }
      },
        h('div', { class: 'card-front' }, '#' + t),
        h('div', { class: 'card-back' }, due ? `복습 ${due}장 · 전체 ${scoped.length}장` : `오늘 복습할 카드 없음 · 전체 ${scoped.length}장`));
    })),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => dlg.close() }, '닫기')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function deckManageRow(deck, cardCount) {
  return h('div', { class: 'row' },
    h('button', {
      onclick: async () => {
        const name = (prompt('덱 이름 변경', deck.name) || '').trim();
        if (name) { await Store.renameDeck(deck.id, name); render(); }
      }
    }, '덱 이름 변경'),
    h('button', {
      class: 'danger',
      onclick: async () => {
        if (!confirm(`'${deck.name}' 덱과 카드 ${cardCount}장을 삭제할까요?`)) return;
        await Store.deleteDeck(deck.id);
        go({});
      }
    }, '덱 삭제'));
}

async function moveCardDialog(card) {
  const decks = (await Store.listDecks()).filter(d => d.id !== card.deckId);
  if (!decks.length) return toast('옮길 다른 덱이 없어요');
  const sel = h('select', { 'aria-label': '이동할 덱' }, decks.map(d => h('option', { value: d.id }, d.name)));
  const dlg = h('dialog', { class: 'dialog' },
    h('h2', null, '다른 덱으로 이동'),
    sel,
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => dlg.close() }, '취소'),
      h('button', {
        type: 'button', class: 'primary',
        onclick: async () => {
          await Store.updateCard(card.id, { deckId: sel.value });
          dlg.close();
          toast('이동됨');
          render();
        }
      }, '이동')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function cardRow(c, extra) {
  const body = c.type === 'cloze' ? clozeNodes(c.front, true) : c.front;
  return h('div', { class: 'card-row' },
    h('div', { class: 'card-text' },
      h('div', { class: 'card-front' + (c.type === 'kanji' ? ' kanji-front' : ''), lang: c.type === 'kanji' ? 'ja' : null }, body),
      c.back ? h('div', { class: 'card-back' }, c.back) : null,
      c.talk ? talkNodes(c) : c.type === 'sentence' || c.vocab ? pronNodes(c) : null,
      c.type === 'kanji' ? kanjiInfoNodes(c) : null,
      exampleNode(c),
      h('div', { class: 'card-meta' },
        c.type === 'kanji' ? h('span', { class: 'tag kind' }, '한자') : null,
        c.type === 'cloze' ? h('span', { class: 'tag kind' }, '빈칸') : null,
        c.type === 'sentence' ? h('span', { class: 'tag kind' }, '문장') : null,
        c.talk ? h('span', { class: 'tag kind' }, '대화') : null,
        c.reverse ? h('span', { class: 'tag kind' }, '↔ 양방향') : null,
        c.star ? h('span', { class: 'tag kind' }, '★') : null,
        c.flag ? h('span', { class: 'tag warn' }, '🚩 수정 필요') : null,
        c.note ? h('span', { class: 'tag warn' }, '오답노트') : null,
        c.wrong ? h('span', { class: 'tag' }, `✗ ${c.wrong}`) : null,
        c.tags.map(t => h('span', { class: 'tag' }, '#' + t)),
        extra || null)),
    h('div', { class: 'card-actions' },
      isReadOnly() || c.script ? null : h('button', {
        class: 'icon-btn', 'aria-label': c.star ? '꼭 외울 것 해제' : '꼭 외울 것으로 표시',
        onclick: async () => { await toggleStar(c); render(); }
      }, c.star ? '★' : '☆'),
      isReadOnly() || c.script ? null : h('button', {
        class: 'icon-btn', 'aria-label': c.flag ? '수정 필요 표시 해제' : '수정 필요로 표시',
        onclick: async () => { await toggleFlag(c); render(); }
      }, c.flag ? '🚩' : '🏳'),
      h('button', { class: 'icon-btn', 'aria-label': '관련 카드', onclick: () => relatedDialog(c) }, '🔗'),
      isReadOnly() ? null : [
        h('button', { class: 'icon-btn', 'aria-label': '수정', onclick: () => editCard(c, render) }, '✎'),
        h('button', { class: 'icon-btn', 'aria-label': '다른 덱으로 이동', onclick: () => moveCardDialog(c) }, '⇄'),
        h('button', {
          class: 'icon-btn', 'aria-label': '삭제',
          onclick: async () => {
            if (!confirm('이 카드를 삭제할까요?')) return;
            await Store.deleteCard(c.id);
            render();
          }
        }, '🗑')
      ]));
}

// 이 카드와 관련 있는 다른 카드 (모든 덱에서). 목록의 카드를 누르면 그 카드의 관련 카드로 이어진다.
// 글자·태그 기준 결과를 먼저 보여주고, 의미 검색이 켜져 있으면 뜻 유사도를 더해 다시 그린다.
const RELATED_LIMIT = 10;
async function relatedDialog(card) {
  const [cards, decks] = await Promise.all([Store.listAllCards(), Store.listDecks()]);
  const names = new Map(decks.map(d => [d.id, d.name]));
  const pool = cards.filter(c => names.has(c.deckId));
  const front = c => (c.type === 'cloze' ? clozeNodes(c.front, true) : c.front);

  const box = h('div');
  const note = h('p', { class: 'hint' });
  const paint = found => box.replaceChildren(found.length
    ? h('div', { class: 'list' }, found.map(({ card: c, reasons }) => h('button', {
        type: 'button', class: 'related-item',
        onclick: () => { dlg.close(); relatedDialog(c); }
      },
        h('div', { class: 'card-front' }, front(c)),
        c.back ? h('div', { class: 'card-back' }, c.back) : null,
        h('div', { class: 'card-meta' },
          h('span', { class: 'tag kind' }, names.get(c.deckId)),
          reasons.map(r => h('span', { class: 'tag' }, r))))))
    : h('p', { class: 'empty' }, '관련된 카드를 찾지 못했어요.\n태그를 달거나 예시 문장을 넣으면 더 잘 찾아요.'));

  const dlg = h('dialog', { class: 'dialog' },
    h('h2', null, '관련 카드'),
    h('div', { class: 'related-base' },
      h('div', { class: 'card-front' }, front(card)),
      card.back ? h('div', { class: 'card-back' }, card.back) : null),
    note, box,
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => dlg.close() }, '닫기')));
  dlg.addEventListener('close', () => dlg.remove());
  paint(Search.related(card, pool).slice(0, RELATED_LIMIT));
  document.body.append(dlg);
  dlg.showModal();

  if (!(window.Embed && Embed.isEnabled())) return note.remove();
  note.textContent = '의미 분석 중…';
  try {
    const semantic = await Embed.similarTo(card, pool, (d, t) => { note.textContent = `의미 분석 중… ${d}/${t}`; });
    if (dlg.isConnected) paint(Search.related(card, pool, semantic).slice(0, RELATED_LIMIT));
    note.remove();
  } catch (e) {
    note.textContent = '의미 분석을 쓸 수 없어요: ' + e.message;
  }
}

// ---------- 플래시카드 세션 (학습 / 오답노트 복습 공용) ----------
const FLASH_BATCH = 20; // 한 번에 보여줄 카드 수

function flashSession({ items, patchFn, onFinish, label: fixedLabel }) {
  // 전체를 무작위로 섞은 뒤 FLASH_BATCH 장씩 나눠서 학습한다.
  const pool = shuffle(items);
  if (!pool.length) return onFinish();
  loadKanjiDict().catch(() => {});
  let queue = pool.splice(0, FLASH_BATCH);
  let total = queue.length;

  const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
  const count = h('div', { class: 'progress-text' });
  const stage = h('div', { class: 'stage' });
  $view.append(count, bar, stage);

  let done = 0;

  function show() {
    stage.replaceChildren();
    const item = queue[0];
    if (!item) return finish();
    const { card, dir } = item;
    bar.firstChild.style.width = `${(done / total) * 100}%`;
    count.textContent = `${done} / ${total}`;

    const flipCard = h('button', { class: 'flip-card', 'aria-label': '카드 뒤집기' }, faceNodes(card, dir, false));
    const buttons = h('div', { class: 'rate', hidden: true },
      h('button', { class: 'danger', onclick: () => rate('again') }, '모름'),
      h('button', { onclick: () => rate('hard') }, '애매'),
      h('button', { class: 'primary', onclick: () => rate('good') }, '알아'));

    // 뒤집은 뒤에만 보이는 보조 버튼: 관련 카드 / 꼭 외울 것 표시
    const relBtn = h('button', { class: 'related-btn', onclick: () => relatedDialog(card.parent || card) }, '🔗 관련 카드 보기');
    const extra = h('div', { class: 'extra-actions', hidden: true }, relBtn, starButton(card, false), flagButton(card, false));

    let flipped = false;
    let flipSeq = 0;
    flipCard.addEventListener('click', () => {
      flipped = !flipped;
      const seq = ++flipSeq;
      flipCard.classList.toggle('flipped', flipped);
      extra.hidden = !flipped;
      replaceAll(flipCard, faceNodes(card, dir, flipped));
      buttons.hidden = !flipped;
      if (flipped && !isKanjiDictLoaded() && extractCardKanji(card).length) {
        loadKanjiDict().then(() => {
          if (!flipped || seq !== flipSeq || !flipCard.isConnected) return;
          const gloss = kanjiGlossNode(card);
          if (gloss && !flipCard.querySelector('.kanji-gloss')) flipCard.append(gloss);
        }).catch(() => {});
      }
    });

    const label = fixedLabel || (dir === 'r' ? '뒤 → 앞' : null);
    appendAll(stage,
      label ? h('div', { class: 'dir-label' }, label) : null,
      flipCard,
      card.tags.length ? h('div', { class: 'study-tags' }, card.tags.map(t => h('span', { class: 'tag' }, '#' + t))) : null,
      h('p', { class: 'hint' }, '카드를 탭하면 뒤집혀요'),
      extra,
      buttons);
  }

  async function rate(result) {
    const item = queue.shift();
    await applyPatch(item.card, patchFn(item.card, item.dir, result));
    if (result === 'again') queue.push(item); // 이번 세션에서 다시 보여준다
    else done++;
    show();
  }

  function finish() {
    bar.firstChild.style.width = '100%';
    count.textContent = `${total} / ${total}`;
    if (pool.length) {
      stage.replaceChildren(
        h('div', { class: 'done' }, '🎉', h('p', null, `${total}장 완료! 남은 카드 ${pool.length}장`)),
        h('button', { class: 'primary big', onclick: nextBatch }, `다음 ${Math.min(FLASH_BATCH, pool.length)}장 계속`),
        h('button', { class: 'big', onclick: onFinish }, '여기까지'));
      return;
    }
    stage.replaceChildren(
      h('div', { class: 'done' }, '🎉', h('p', null, '학습을 마쳤어요!')),
      h('button', { class: 'primary big', onclick: onFinish }, '돌아가기'));
  }

  function nextBatch() {
    queue = pool.splice(0, FLASH_BATCH);
    total = queue.length;
    done = 0;
    show();
  }

  show();
}

async function renderStudy(deckId) {
  setHeader('학습', { deckId, tag: nav.tag });
  const cards = (await deckCards(deckId)).filter(c => !c.script);
  const scoped = nav.tag ? cards.filter(c => c.tags.includes(nav.tag)) : cards;
  // 한자 덱에서는 복습할 한자에 새 한자를 조금씩 더해서 학습한다.
  const kanjiDeck = !isVirtualDeck(deckId) && isKanjiDeck((await Store.listDecks()).find(d => d.id === deckId));
  // JLPT 단어 카드도 새 단어를 조금씩 더한다.
  flashSession({
    items: [...dueItems(scoped), ...(kanjiDeck ? newKanjiItems(scoped) : []), ...newVocabItems(scoped)],
    patchFn: ratePatch,
    onFinish: () => go({ deckId, tag: nav.tag })
  });
}

// 전체 무작위: 복습 일정과 상관없이 (태그로 고른) 카드 전체를 섞어서 푼다.
// 평가는 '학습'과 똑같이 복습 일정·오답노트에 반영된다. 양방향·문장 카드는 방향을 무작위로 고른다.
async function renderRandom(deckId) {
  setHeader('전체 무작위', { deckId, tag: nav.tag });
  const cards = (await deckCards(deckId)).filter(c => !c.script);
  const scoped = nav.tag ? cards.filter(c => c.tags.includes(nav.tag)) : cards;
  flashSession({
    items: scoped.map(card => ({
      card, dir: (card.type === 'sentence' || (card.type === 'basic' && card.reverse)) && Math.random() < 0.5 ? 'r' : 'f'
    })),
    patchFn: ratePatch,
    onFinish: () => go({ deckId, tag: nav.tag })
  });
}

// 문장 문제: 문장 카드와 예시 문장을 모두 섞어, 항상 뜻을 먼저 보여주고 일본어 문장을 떠올리게 한다.
// 복습 일정은 건드리지 않고, 틀린 문장 카드만 오답노트에 담는다. (예시 문장은 기록하지 않는다)
async function renderSentence(deckId) {
  setHeader('문장 문제', { deckId, tag: nav.tag });
  const cards = (await deckCards(deckId)).filter(c => !c.script);
  const scoped = nav.tag ? cards.filter(c => c.tags.includes(nav.tag)) : cards;
  flashSession({
    items: sentenceItems(scoped),
    patchFn: (card, dir, result) => (card.virtual ? {} : noteRatePatch(card, dir, result)),
    label: '뜻을 보고 일본어로 말해 보세요',
    onFinish: () => go({ deckId, tag: nav.tag })
  });
}

// ---------- 4지선다 ----------
function makeQuestion(card, dir, pool) {
  let prompt, answer, distractors;
  if (card.type === 'cloze') {
    const answers = clozeAnswers(card.front);
    if (!answers.length) return null;
    answer = answers[0];
    prompt = clozeNodes(card.front, false, 0);
    distractors = pool
      .filter(c => c.id !== card.id && c.type === 'cloze')
      .flatMap(c => clozeAnswers(c.front));
  } else {
    const f = dir === 'f';
    prompt = f ? card.front : card.back;
    answer = f ? card.back : card.front;
    distractors = pool
      .filter(c => c.id !== card.id && isPairCard(c) && (c.type === 'kanji') === (card.type === 'kanji'))
      .map(c => (f ? c.back : c.front));
  }
  distractors = unique(distractors.filter(w => w !== answer));
  if (!distractors.length) return null;
  return {
    card, prompt, answer,
    options: shuffle([answer, ...shuffle(distractors).slice(0, 3)])
  };
}

async function renderQuiz(deckId) {
  setHeader('4지선다', { deckId, tag: nav.tag });
  const all = (await deckCards(deckId)).filter(c => !c.script);
  const scoped = nav.tag ? all.filter(c => c.tags.includes(nav.tag)) : all;

  const questions = shuffle(scoped)
    .map(c => makeQuestion(c, (c.type === 'sentence' || (c.type === 'basic' && c.reverse)) && Math.random() < 0.5 ? 'r' : 'f', all))
    .filter(Boolean)
    .slice(0, QUIZ_LENGTH);

  if (!questions.length) {
    $view.append(h('p', { class: 'empty' }, '보기를 만들 카드가 부족해요.\n카드를 더 추가해 주세요.'));
    return;
  }

  const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
  const count = h('div', { class: 'progress-text' });
  const stage = h('div', { class: 'stage' });
  $view.append(count, bar, stage);

  let i = 0, score = 0;

  function show() {
    stage.replaceChildren();
    bar.firstChild.style.width = `${(i / questions.length) * 100}%`;
    count.textContent = `${i} / ${questions.length}`;
    if (i >= questions.length) return finish();

    const q = questions[i];
    const next = h('button', { class: 'primary big', hidden: true, onclick: () => { i++; show(); } },
      i === questions.length - 1 ? '결과 보기' : '다음');

    const star = starButton(q.card, true);
    const flag = flagButton(q.card, true);
    const buttons = q.options.map(opt => {
      const b = h('button', { class: 'opt' }, opt);
      b.addEventListener('click', () => choose(b, opt));
      return b;
    });

    async function choose(btn, opt) {
      buttons.forEach(b => { b.disabled = true; });
      buttons.find(b => b.textContent === q.answer).classList.add('correct');
      if (opt === q.answer) {
        score++;
        await applyPatch(q.card, correctNotePatch(q.card));
      } else {
        btn.classList.add('wrong');
        await applyPatch(q.card, wrongPatch(q.card));
      }
      next.hidden = false;
      if (star) star.hidden = false;
      if (flag) flag.hidden = false;
    }

    appendAll(stage, h('div', { class: 'quiz-q' }, q.prompt), h('div', { class: 'options' }, buttons), star, flag, next);
  }

  function finish() {
    count.textContent = `${questions.length} / ${questions.length}`;
    replaceAll(stage,
      h('div', { class: 'done' }, score === questions.length ? '🎉' : '👍',
        h('p', null, `${questions.length}문제 중 ${score}개 정답`)),
      isReadOnly() ? null : h('p', { class: 'hint' }, '틀린 문제는 오답노트에 담겼어요.'),
      h('button', { class: 'primary big', onclick: () => render() }, '다시 풀기'),
      h('button', { onclick: () => go({ deckId, tag: nav.tag }) }, '덱으로 돌아가기'));
  }

  show();
}

// ---------- 매칭 게임 ----------
async function renderMatch(deckId) {
  setHeader('매칭 게임', { deckId, tag: nav.tag });
  const all = (await deckCards(deckId)).filter(c => !c.script);
  const scoped = (nav.tag ? all.filter(c => c.tags.includes(nav.tag)) : all).filter(isPairCard);
  const picked = shuffle(scoped).slice(0, MATCH_PAIRS);

  if (picked.length < 2) {
    $view.append(h('p', { class: 'empty' }, '기본 카드가 2장 이상 필요해요.'));
    return;
  }

  const status = h('div', { class: 'progress-text' });
  const grid = h('div', { class: 'match-grid' });
  $view.append(status, grid);

  const byId = new Map(picked.map(c => [c.id, c]));
  const makeItem = (c, side) => {
    const b = h('button', { class: 'match-item' }, side === 'l' ? c.front : c.back);
    b.dataset.id = c.id;
    b.dataset.side = side;
    return b;
  };
  const lefts = shuffle(picked).map(c => makeItem(c, 'l'));
  const rights = shuffle(picked).map(c => makeItem(c, 'r'));
  grid.append(
    h('div', { class: 'match-col' }, lefts),
    h('div', { class: 'match-col' }, rights));

  const started = Date.now();
  const missed = new Set();
  let matched = 0, mistakes = 0, selected = null;
  const updateStatus = () => { status.textContent = `${matched} / ${picked.length} · 실수 ${mistakes}`; };
  updateStatus();

  [...lefts, ...rights].forEach(btn => btn.addEventListener('click', async () => {
    if (btn.classList.contains('matched')) return;

    if (!selected || selected.dataset.side === btn.dataset.side) {
      selected?.classList.remove('selected');
      selected = btn;
      btn.classList.add('selected');
      return;
    }

    const first = selected;
    selected = null;
    first.classList.remove('selected');

    if (first.dataset.id === btn.dataset.id) {
      first.classList.add('matched');
      btn.classList.add('matched');
      matched++;
      updateStatus();
      if (matched === picked.length) finish();
    } else {
      mistakes++;
      updateStatus();
      [first, btn].forEach(b => {
        b.classList.add('wrong');
        setTimeout(() => b.classList.remove('wrong'), 450);
      });
      // 헷갈린 카드는 오답노트에 (게임당 카드별 한 번만)
      for (const id of [first.dataset.id, btn.dataset.id]) {
        if (missed.has(id)) continue;
        missed.add(id);
        const card = byId.get(id);
        await applyPatch(card, wrongPatch(card));
      }
    }
  }));

  function finish() {
    const sec = Math.round((Date.now() - started) / 1000);
    replaceAll(grid,
      h('div', { class: 'done' }, '🎉', h('p', null, `${sec}초 · 실수 ${mistakes}번`)),
      mistakes > 0 && !isReadOnly() ? h('p', { class: 'hint' }, '헷갈린 카드는 오답노트에 담겼어요.') : null,
      h('button', { class: 'primary big', onclick: () => render() }, '한 판 더'),
      h('button', { onclick: () => go({ deckId, tag: nav.tag }) }, '덱으로 돌아가기'));
  }
}

// ---------- 전체 검색 ----------
const SEARCH_LIMIT = 100;
const SEMANTIC_LIMIT = 20;
let lastQuery = '';

async function renderSearch() {
  setHeader('검색');
  const [cards, decks] = await Promise.all([Store.listAllCards(), Store.listDecks()]);
  const names = new Map(decks.map(d => [d.id, d.name]));
  const pool = cards.filter(c => names.has(c.deckId));
  const deckChip = c => h('button', {
    class: 'tag kind', type: 'button', onclick: () => go({ deckId: c.deckId })
  }, names.get(c.deckId));

  const input = h('input', {
    type: 'search', class: 'search', value: lastQuery,
    placeholder: '한글 · English · 日本語 · romaji 로 검색',
    autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false'
  });
  const info = h('p', { class: 'hint' });
  const listEl = h('div', { class: 'list' });
  const semEl = h('div', { class: 'list' });

  // 의미 검색: 글자가 안 맞아도 뜻이 비슷한 카드를 아래에 덧붙인다 (설정에서 켠 경우에만)
  let seq = 0, timer;
  const semanticPaint = (q, found, baseInfo) => {
    clearTimeout(timer);
    const mine = ++seq;
    semEl.replaceChildren();
    if (!q.trim() || !(window.Embed && Embed.isEnabled())) return;
    timer = setTimeout(async () => {
      try {
        const sims = await Embed.similarToText(q, pool, (d, t) => {
          if (mine === seq) info.textContent = `의미 분석 중… ${d}/${t}`;
        });
        if (mine !== seq) return;
        info.textContent = baseInfo;
        const seen = new Set(found.map(c => c.id));
        const more = pool
          .filter(c => !seen.has(c.id) && (sims.get(c.id) || 0) >= Search.SEMANTIC_MIN)
          .sort((a, b) => sims.get(b.id) - sims.get(a.id))
          .slice(0, SEMANTIC_LIMIT);
        if (!more.length) return;
        appendAll(semEl, h('p', { class: 'hint' }, '뜻이 비슷한 카드'),
          more.map(c => cardRow(c, [deckChip(c), h('span', { class: 'tag' }, `의미 ${Math.round(sims.get(c.id) * 100)}%`)])));
      } catch (e) {
        if (mine === seq) info.textContent = '의미 검색을 쓸 수 없어요: ' + e.message;
      }
    }, 400);
  };

  const paint = () => {
    lastQuery = input.value;
    listEl.replaceChildren();
    if (!input.value.trim()) {
      info.textContent = `카드 ${pool.length}장 전체에서 찾아요. 뜻·발음·예문·태그 어디에 있어도 나와요.`;
      return semanticPaint('', [], '');
    }
    const found = Search.filter(pool, input.value, names);
    info.textContent = found.length ? `${found.length}장` : '검색 결과가 없어요.';
    for (const c of found.slice(0, SEARCH_LIMIT)) listEl.append(cardRow(c, deckChip(c)));
    if (found.length > SEARCH_LIMIT) {
      listEl.append(h('p', { class: 'hint' }, `처음 ${SEARCH_LIMIT}장만 보여줘요. 검색어를 더 적어 보세요.`));
    }
    semanticPaint(input.value, found, info.textContent);
  };
  input.addEventListener('input', paint);
  $view.append(input, info, listEl, semEl);
  paint();
}

// ---------- 오답노트 ----------
async function loadNoteCards() {
  const [cards, decks] = await Promise.all([Store.listAllCards(), Store.listDecks()]);
  const names = new Map(decks.map(d => [d.id, d.name]));
  const list = cards
    .filter(c => c.note && names.has(c.deckId))
    .sort((a, b) => b.wrong - a.wrong);
  return { list, names };
}

async function renderNote() {
  setHeader('오답노트');
  const { list, names } = await loadNoteCards();

  if (!list.length) {
    $view.append(h('p', { class: 'empty' }, '오답노트가 비어 있어요.\n학습이나 퀴즈에서 틀린 카드가 여기에 모여요.'));
    return;
  }

  $view.append(
    h('button', { class: 'primary big', onclick: () => go({ tab: 'note', mode: 'study' }) },
      `오답 복습 (${list.length}장)`),
    h('p', { class: 'hint' }, `'알아'를 ${NOTE_CLEAR_STREAK}번 연속 맞히면 오답노트에서 빠져요.`));

  const listEl = h('div', { class: 'list' });
  for (const c of list) {
    const row = cardRow(c, h('span', { class: 'tag' }, names.get(c.deckId)));
    row.append(h('button', {
      class: 'icon-btn', 'aria-label': '오답노트에서 빼기',
      onclick: async () => {
        await Store.updateCard(c.id, { note: false, streak: 0 });
        render();
      }
    }, '✓'));
    listEl.append(row);
  }
  $view.append(listEl);
}

async function renderNoteStudy() {
  setHeader('오답 복습', { tab: 'note' });
  const { list } = await loadNoteCards();
  flashSession({
    items: list.map(card => ({ card, dir: 'f' })),
    patchFn: noteRatePatch,
    onFinish: () => go({ tab: 'note' })
  });
}

// ---------- 설정 ----------
// 의미 검색(임베딩) 켜기/끄기. 켜면 모델(약 135MB)을 한 번 받고 모든 카드를 분석해 둔다.
function semanticPanel() {
  const on = Embed.isEnabled();
  const status = h('p', null, on
    ? '켜져 있어요. 관련 카드와 검색에서 뜻이 비슷한 카드도 찾아요.'
    : '카드의 뜻이 비슷한 것도 찾아요 (犬 ↔ 猫, 개 ↔ dog). 처음 한 번 약 135MB 모델을 받고, 계산은 이 기기에서만 해요. 카드 내용은 밖으로 나가지 않아요.');
  const btn = h('button', { class: on ? '' : 'primary' }, on ? '끄기 (분석 데이터 삭제)' : '켜기 (약 135MB 다운로드)');
  btn.addEventListener('click', async () => {
    if (!on && !confirm('약 135MB를 내려받아요. Wi-Fi에 연결돼 있나요? 계속할까요?')) return;
    btn.disabled = true;
    try {
      if (on) {
        await Embed.disable();
        toast('껐어요');
      } else {
        await Embed.enable((l, t) => { status.textContent = `모델 받는 중… ${Math.round(l / 1048576)} / ${Math.round(t / 1048576)}MB`; });
        await Embed.ensureIndex(await Store.listAllCards(), (d, t) => { status.textContent = `카드 분석 중… ${d}/${t}`; });
        toast('켜졌어요');
      }
      render();
    } catch (e) {
      status.textContent = '실패: ' + e.message;
      btn.disabled = false;
    }
  });
  return h('section', { class: 'panel' }, h('h2', null, '의미 검색 (AI)'), status, btn);
}

// 테마: 'system'(기기 설정을 따름) | 'light' | 'dark'. index.html 의 인라인 스크립트가 첫 화면을 먼저 맞춘다.
const THEME_KEY = 'theme';
const THEME_LABELS = { system: '시스템', light: '라이트', dark: '다크' };
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = localStorage.getItem(THEME_KEY) || 'system';
  const dark = t === 'dark' || (t === 'system' && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#1e2028' : '#4f6df5';
}
darkQuery.addEventListener('change', applyTheme);
applyTheme();

function themePanel() {
  const cur = localStorage.getItem(THEME_KEY) || 'system';
  return h('section', { class: 'panel' },
    h('h2', null, '화면 테마'),
    h('div', { class: 'row' }, Object.entries(THEME_LABELS).map(([k, label]) =>
      h('button', {
        class: k === cur ? 'primary' : '',
        onclick: () => { localStorage.setItem(THEME_KEY, k); applyTheme(); render(); }
      }, label))));
}

function renderSettings() {
  setHeader('설정');
  $view.append(themePanel());
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (!confirm('가져오면 현재 데이터가 백업 파일 내용으로 교체돼요. 계속할까요?')) return;
    try {
      await Store.importAll(await file.text());
      toast('가져오기 완료');
      go({});
    } catch (e) {
      toast('가져오기 실패: ' + e.message);
    }
  });

  const sync = window.Sync && window.Sync.state;
  if (sync && sync.enabled) {
    $view.append(h('section', { class: 'panel' },
      h('h2', null, '클라우드 동기화'),
      sync.user
        ? [
            h('p', null, `${sync.user.name || sync.user.email} 계정으로 로그인됨`
              + (sync.syncing ? ' · 동기화 중…' : ' · 동기화됨')),
            h('p', null, sync.isOwner
              ? '소유자 계정이에요. 이 기기의 카드가 클라우드와 동기화돼요.'
              : '본인 계정의 데이터예요. 다른 사람의 카드와 섞이지 않고, 같은 계정으로 로그인한 기기끼리 동기화돼요.'),
            h('p', null, '로그아웃하면 소유자의 카드를 읽기 전용으로 보게 돼요. 로그인한 계정의 카드는 다시 로그인하면 돌아와요.'),
            sync.error ? h('p', { class: 'error' }, sync.error) : null,
            h('button', { onclick: () => window.Sync.signOut() }, '로그아웃')
          ]
        : [
            h('p', null, '지금은 읽기 전용이에요. 카드를 보고 학습만 할 수 있어요. 본인 카드를 만들고 오답노트를 쓰려면 구글 계정으로 로그인하세요.'),
            sync.error ? h('p', { class: 'error' }, sync.error) : null,
            h('button', { class: 'primary', onclick: () => window.Sync.signIn() }, '구글로 로그인')
          ]));
  }

  if (window.Embed) $view.append(semanticPanel());

  // 게스트는 가져오기(데이터 교체)를 쓸 수 없다.
  if (isReadOnly()) return;
  $view.append(h('section', { class: 'panel' },
    h('h2', null, '백업'),
    h('p', null, '카드는 이 기기의 브라우저에만 저장돼요. 브라우저 데이터를 지우면 사라지니 가끔 백업하세요.'),
    h('div', { class: 'row' },
      h('button', {
        class: 'primary',
        onclick: async () => {
          const blob = new Blob([await Store.exportAll()], { type: 'application/json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: `flashcard-backup-${new Date().toISOString().slice(0, 10)}.json` });
          a.click();
          URL.revokeObjectURL(a.href);
        }
      }, '내보내기'),
      h('button', { onclick: () => fileInput.click() }, '가져오기'),
      fileInput)));
}

// 다른 기기에서 바뀐 내용이 들어오면 화면을 갱신한다.
// 학습/퀴즈 진행 중이거나 입력 중이면 방해하지 않는다.
Store.onRemoteChange(() => {
  if (nav.mode || document.querySelector('dialog[open]')) return;
  const el = document.activeElement;
  if (el && /^(TEXTAREA|INPUT|SELECT)$/.test(el.tagName)) return;
  render();
});
let lastReadOnly = isReadOnly();
window.addEventListener('sync-state', () => {
  // 로그인 상태가 바뀌어 편집 권한이 달라지면 화면을 다시 그린다.
  const changed = lastReadOnly !== isReadOnly();
  lastReadOnly = isReadOnly();
  const busy = nav.mode || document.querySelector('dialog[open]');
  if (nav.tab === 'settings' || (changed && !busy)) render();
});

Store.requestPersistence();
render();
openSharedScript();
