# 가타카나 단어 덱 데이터 원본. python3 tools/katakana_src.py 로 katakana-data.json 을 만든다.
# JLPT 급수별 단어는 vocab-data.json 에서 가타카나로만 쓴 단어를 골라 오고, 여기서는 원어만 붙인다.
# 원어: 영어가 아니면 (언어)를 붙이고, 일본에서 만든 영어 조합은 (일본식 영어)로 적는다.
import json, re, os

ORIGIN = {
 # N5
 'アパート': 'apartment', 'エレベーター': 'elevator', 'カップ': 'cup', 'カメラ': 'camera', 'カレー': 'curry',
 'カレンダー': 'calendar', 'ギター': 'guitar', 'クラス': 'class', 'グラム': 'gram', 'コート': 'coat',
 'コーヒー': 'koffie (네덜란드어)', 'コップ': 'kop (네덜란드어)', 'シャツ': 'shirt', 'シャワー': 'shower',
 'スカート': 'skirt', 'ストーブ': 'stove', 'スプーン': 'spoon', 'スポーツ': 'sports', 'ズボン': 'jupon (프랑스어)',
 'セーター': 'sweater', 'ゼロ': 'zero', 'タクシー': 'taxi', 'テープ': 'tape', 'テープレコーダー': 'tape recorder',
 'テーブル': 'table', 'テスト': 'test', 'デパート': 'department store (줄임)', 'テレビ': 'television (줄임)',
 'ドア': 'door', 'トイレ': 'toilet', 'ナイフ': 'knife', 'ニュース': 'news', 'ネクタイ': 'necktie', 'ノート': 'notebook (줄임)',
 'パーティー': 'party', 'バス': 'bus', 'バター': 'butter', 'パン': 'pão (포르투갈어)', 'ハンカチ': 'handkerchief',
 'フィルム': 'film', 'プール': 'pool', 'フォーク': 'fork', 'ページ': 'page', 'ベッド': 'bed', 'ペット': 'pet',
 'ペン': 'pen', 'ボールペン': 'ball pen (일본식 영어)', 'ポケット': 'pocket', 'ポスト': 'post', 'ボタン': 'botão (포르투갈어)',
 'ホテル': 'hotel', 'マッチ': 'match', 'メートル': 'mètre (프랑스어)', 'ラジオ': 'radio', 'ラジオカセ': 'radio cassette (줄임)',
 'レコード': 'record', 'レストラン': 'restaurant', 'ワイシャツ': 'white shirt',
 # N4
 'ガソリン': 'gasoline', 'ステレオ': 'stereo', 'テキスト': 'text(book)', 'オートバイ': 'auto + bicycle (일본식 영어)',
 'アフリカ': 'Africa', 'ガラス': 'glas (네덜란드어)', 'エスカレーター': 'escalator', 'ガス': 'gas',
 'アルバイト': 'Arbeit (독일어)', 'サンドイッチ': 'sandwich', 'ビル': 'building (줄임)', 'パパ': 'papa', 'ベル': 'bell',
 'スクリーン': 'screen', 'サラダ': 'salad', 'ステーキ': 'steak', 'オーバー': 'overcoat / over', 'アナウンサー': 'announcer',
 'ジャム': 'jam', 'ワープロ': 'word processor (줄임)', 'パソコン': 'personal computer (줄임)', 'アメリカ': 'America',
 'サンダル': 'sandal', 'レジ': 'register (줄임)', 'ハンバーグ': 'Hamburg steak (줄임)', 'プレゼント': 'present',
 'スーツ': 'suit', 'ファックス': 'fax', 'アジア': 'Asia', 'カーテン': 'curtain', 'アクセサリー': 'accessory',
 'スーツケース': 'suitcase', 'コンサート': 'concert', 'ケーキ': 'cake', 'ガソリンスタンド': 'gasoline stand (일본식 영어)',
 'テニス': 'tennis', 'ピアノ': 'piano', 'タイプ': 'type', 'アルコール': 'alcohol', 'ソフト': 'soft(ware)',
 # N3
 'ジーンズ': 'jeans', 'ジュース': 'juice', 'スイッチ': 'switch', 'スープ': 'soup', 'スキー': 'ski', 'スケート': 'skate',
 'スケジュール': 'schedule', 'スター': 'star', 'スタイル': 'style', 'スタンド': 'stand', 'スピーチ': 'speech', 'セット': 'set',
 'アイスクリーム': 'ice cream', 'アウト': 'out', 'アルバム': 'album', 'イメージ': 'image', 'インク': 'ink',
 'インタビュー': 'interview', 'ウイスキー': 'whisky', 'エネルギー': 'Energie (독일어)', 'エンジン': 'engine',
 'オフィス': 'office', 'カー': 'car', 'カード': 'card', 'キャプテン': 'captain', 'キャンプ': 'camp', 'クラシック': 'classic',
 'グラス': 'glass', 'グランド': 'ground', 'クリーム': 'cream', 'クリスマス': 'Christmas', 'グループ': 'group', 'ケース': 'case',
 'ゲーム': 'game', 'コーチ': 'coach', 'コード': 'cord / code', 'ゴール': 'goal', 'サービス': 'service', 'サイン': 'sign',
 'ママ': 'mama', 'ミス': 'miss / mistake', 'ミルク': 'milk', 'メモ': 'memo', 'メンバー': 'member', 'ユーモア': 'humor',
 'ヨーロッパ': 'Europa (포르투갈어·네덜란드어)', 'ヨット': 'yacht', 'ライター': 'lighter / writer', 'ラケット': 'racket',
 'レベル': 'level', 'ロケット': 'rocket', 'ワイン': 'wine', 'アップ': 'up', 'アンケート': 'enquête (프랑스어)',
 'コンテスト': 'contest', 'センター': 'center', 'ソファー': 'sofa', 'タイプライター': 'typewriter', 'ダイヤ': 'diamond / diagram',
 'タオル': 'towel', 'ダンス': 'dance', 'チーズ': 'cheese', 'チーム': 'team', 'チャンス': 'chance', 'デート': 'date',
 'デモ': 'demonstration (줄임)', 'テント': 'tent', 'トップ': 'top', 'ドライブ': 'drive', 'トラック': 'truck / track',
 'ドラマ': 'drama', 'トランプ': 'trump (카드놀이)', 'トレーニング': 'training', 'ドレス': 'dress', 'トン': 'ton',
 'トンネル': 'tunnel', 'ノー': 'no', 'ノック': 'knock', 'パーセント': 'percent', 'バイオリン': 'violin', 'ハイキング': 'hiking',
 'パイプ': 'pipe', 'パイロット': 'pilot', 'パス': 'pass', 'パスポート': 'passport', 'バッグ': 'bag', 'バランス': 'balance',
 'ハンサム': 'handsome', 'ビール': 'bier (네덜란드어)', 'ピクニック': 'picnic', 'ビデオ': 'video', 'ピン': 'pin', 'プラス': 'plus',
 'プラスチック': 'plastic', 'プラン': 'plan', 'ブレーキ': 'brake', 'プロ': 'professional (줄임)', 'ベルト': 'belt',
 'ペンキ': 'pek (네덜란드어)', 'ベンチ': 'bench', 'ボーイ': 'boy', 'ボート': 'boat', 'ホーム': 'platform / home',
 'ボール': 'ball', 'マーケット': 'market', 'マイク': 'mic(rophone)', 'マイナス': 'minus', 'マスター': 'master',
 'ショック': 'shock', 'ストレス': 'stress', 'タイトル': 'title', 'ダウン': 'down', 'チャイム': 'chime', 'データ': 'data',
 'デザイン': 'design', 'デザート': 'dessert', 'マスコミ': 'mass communication (줄임)', 'マッサージ': 'massage',
 'メッセージ': 'message', 'ラベル': 'label', 'ルール': 'rule',
}

# 게임·IT: 게임 회사·온라인 게임·보이스룸에서 자주 쓰는 말 [단어, 뜻, 원어]
GAME = [
 ['キャラクター', '캐릭터', 'character'], ['プレイヤー', '플레이어', 'player'], ['アイテム', '아이템', 'item'],
 ['スキル', '스킬', 'skill'], ['クエスト', '퀘스트', 'quest'], ['ダンジョン', '던전', 'dungeon'], ['ボス', '보스', 'boss'],
 ['ガチャ', '뽑기 (가챠)', 'ガチャガチャ (캡슐 뽑기 기계 소리, 일본어)'], ['ログイン', '로그인', 'log in'],
 ['アップデート', '업데이트', 'update'], ['サーバー', '서버', 'server'], ['バグ', '버그', 'bug'], ['リリース', '출시, 릴리스', 'release'],
 ['デザイナー', '디자이너', 'designer'], ['プログラマー', '프로그래머', 'programmer'], ['プランナー', '기획자', 'planner'],
 ['ディレクター', '디렉터', 'director'], ['プロデューサー', '프로듀서', 'producer'], ['イベント', '이벤트', 'event'],
 ['ランキング', '랭킹', 'ranking'], ['ステージ', '스테이지', 'stage'], ['ギルド', '길드', 'guild'], ['ドロップ', '드롭', 'drop'],
 ['コントローラー', '컨트롤러', 'controller'], ['キャンセル', '취소', 'cancel'], ['セーブ', '저장', 'save'], ['ロード', '로드, 불러오기', 'load'],
 ['ダウンロード', '다운로드', 'download'], ['アカウント', '계정', 'account'], ['パスワード', '비밀번호', 'password'],
 ['フレンド', '친구 (게임 안)', 'friend'], ['チャット', '채팅', 'chat'], ['ボイスチャット', '보이스챗', 'voice chat'],
 ['ミーティング', '회의, 미팅', 'meeting'], ['スマホ', '스마트폰', 'smartphone (줄임)'], ['アプリ', '앱', 'application (줄임)'],
]

# 특수 표기: 기본자 다음 단계. 작은 ァィゥェォ·ュ 조합, ヴ 등이 들어간 단어
SPECIAL = [
 ['ファイル', '파일', 'file'], ['ファン', '팬', 'fan'], ['ファッション', '패션', 'fashion'], ['カフェ', '카페', 'café (프랑스어)'],
 ['フェスティバル', '축제', 'festival'], ['フィットネス', '피트니스', 'fitness'], ['フォト', '사진', 'photo'],
 ['ティッシュ', '티슈', 'tissue'], ['ディスク', '디스크', 'disk'], ['ボランティア', '자원봉사', 'volunteer'],
 ['ウィンドウ', '창 (컴퓨터)', 'window'], ['ウェブ', '웹', 'web'], ['ウェイター', '웨이터', 'waiter'], ['ウォーキング', '워킹, 걷기', 'walking'],
 ['チェック', '체크', 'check'], ['シェア', '공유', 'share'], ['ジェットコースター', '롤러코스터', 'jet coaster (일본식 영어)'],
 ['ジェスチャー', '제스처', 'gesture'], ['ヴィンテージ', '빈티지', 'vintage'], ['デュエット', '듀엣', 'duet'],
 ['メニュー', '메뉴', 'menu'], ['コンピューター', '컴퓨터', 'computer'], ['インターネット', '인터넷', 'internet'],
 ['シャンプー', '샴푸', 'shampoo'], ['チョコレート', '초콜릿', 'chocolate'], ['キャッシュ', '현금, 캐시', 'cash / cache'],
 ['クォーター', '쿼터, 4분의 1', 'quarter'],
]

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
vocab = json.load(open(os.path.join(root, 'vocab-data.json')))['levels']
K = re.compile(r'^[゠-ヿー・]+$')
sets = {}
for level in ['N5', 'N4', 'N3']:
    words = [w for w in vocab[level] if K.match(w[0])]
    missing = [w[0] for w in words if w[0] not in ORIGIN]
    assert not missing, missing
    sets[level] = [[w[0], w[2], ORIGIN[w[0]]] for w in words]
seen = {w[0] for l in sets.values() for w in l}
for key, lst in (('game', GAME), ('special', SPECIAL)):
    for w in lst:
        assert K.match(w[0]) and w[0] not in seen, w
        seen.add(w[0])
    sets[key] = lst
json.dump({'sets': sets}, open(os.path.join(root, 'katakana-data.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print({k: len(v) for k, v in sets.items()})
