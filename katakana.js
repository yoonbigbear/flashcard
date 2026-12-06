// 가타카나 단어 덱: 기본 글자를 외운 다음, 가타카나로 쓴 단어(주로 외래어)를 읽는 연습을 하는 일반 카드 덱.
//
// 카드(type 'basic')
//   front  가타카나 단어,  back  한국어 뜻 + 원어
//   pronKo  한국어 발음 (읽기 연습용이라 장음을 '-' 로 남긴다: コーヒー → 코-히-)
//   vocab  true (JLPT 단어 덱처럼 새 단어를 학습 때 20개씩 꺼낸다. vocab.js 참고),  no  순서
//   tags   [세트 이름, '가타카나']
// 앞면의 가타카나를 소리 내어 읽고 원래 단어를 떠올린 뒤 뒤집어 맞춰 본다.
//
// 데이터(katakana-data.json, tools/katakana_src.py 로 만든다)
//   sets[세트]  [[단어, 뜻, 원어], ...]
//   N5·N4·N3 는 vocab-data.json 에서 가타카나로만 쓴 JLPT 단어, game 은 게임·IT 용어,
//   special 은 ファ·ティ·ウィ·ヴ 처럼 작은 글자 조합이 들어간 단어.
const KATAKANA_SETS = [
  ['all', '전체 (모든 세트)', '가타카나'],
  ['N5', 'JLPT N5 단어 · 58개', '가타카나 N5'],
  ['N4', 'JLPT N4 단어 · 40개', '가타카나 N4'],
  ['N3', 'JLPT N3 단어 · 121개', '가타카나 N3'],
  ['game', '게임·IT 용어 · 36개', '가타카나 게임·IT'],
  ['special', '특수 표기 (ファ·ティ·ウィ 등) · 27개', '가타카나 특수 표기']
];
const KATAKANA_TAG = { N5: 'N5', N4: 'N4', N3: 'N3', game: '게임·IT', special: '특수 표기' };

let katakanaDataPromise = null;
function loadKatakanaData() {
  if (!katakanaDataPromise) {
    katakanaDataPromise = fetch('katakana-data.json')
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(e => { katakanaDataPromise = null; throw e; });
  }
  return katakanaDataPromise;
}

const katakanaName = key => (KATAKANA_SETS.find(([k]) => k === key) || [])[2] || '가타카나';

async function createKatakanaDeck(name, key) {
  const { sets } = await loadKatakanaData();
  const keys = key === 'all' ? Object.keys(KATAKANA_TAG) : [key];
  if (!keys.every(k => sets[k])) throw new Error('unknown set');
  const deck = await Store.addDeck(name);
  let no = 0;
  await Store.addCards(deck.id, keys.flatMap(k => sets[k].map(([word, mean, origin]) => ({
    type: 'basic', front: word, back: `${mean}\n원어: ${origin}`,
    pronKo: JP.kanaToHangul(word, { read: true }), tags: [KATAKANA_TAG[k], '가타카나'], vocab: true, no: ++no
  }))));
  return deck;
}
