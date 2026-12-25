'use strict';
// 対応表の書き方の見本（すべて架空）。最初の1回だけデータベースに入り、その後は画面の「対応表」で直す。
// 実際の機械で使う前に、本物の内容へ入れ替え、機械に詳しい人が確認すること。

// 原因。level: 1=お客様 2=リモート 3=訪問 / parts: 使う部品の部位コード（号機カルテと共通） / zone: 模式図の場所
const causes = {
  lens: { name: '下部保護レンズの汚れ・焼け', level: 1, parts: ['HEAD-LENS-L'], zone: 'head', min: 10, why: 'スパッタやヒュームがレンズに付くと、レーザーを吸収して熱くなり、出力も落ちます。', steps: ['加工を止め、画面でレーザーが停止していることを確認する', 'ヘッドが冷めるまで待つ', '取扱説明書の手順でレンズホルダーを引き出し、開口部をすぐにふさぐ', 'レンズに焼けや曇りがあれば新品に交換する。ガラス面には触れない', 'ホルダーを戻し、試し切りで確認する'], ref: '取扱説明書 5-2「保護レンズの交換」' },
  optics: { name: 'ヘッド内部の光学部品の汚れ', level: 3, parts: ['HEAD'], zone: 'head', min: 90, why: '保護レンズを替えても熱い場合、その奥のレンズまで汚れが入った可能性があります。', steps: ['現場でヘッドを開けず、清浄な環境で点検できるよう交換用ヘッドを用意する', '保護レンズ側のシールの状態を確認する', '交換後に焦点位置と芯出しを調整する'], tools: ['クリーンカバー', 'パワーメーター'], ref: 'サービス手順書 S-12' },
  nozzle: { name: 'ノズルの摩耗・変形・芯ずれ', level: 1, parts: ['NOZ'], zone: 'head', min: 10, why: '穴がつぶれたり中心がずれたりすると、ガスの流れが乱れて切断面が荒れます。', steps: ['加工を止め、画面でレーザーが停止していることを確認する', 'ノズルが冷めるまで待つ', 'ノズルを外し、穴の変形やスパッタの付着を見る', '同じ口径の新品に交換する', '画面の案内で芯出しと倣いセンサーの校正を行い、試し切りする'], ref: '取扱説明書 5-1「ノズルの交換」' },
  focus: { name: '焦点位置・切断条件のずれ', level: 2, parts: [], zone: 'pc', min: 15, why: '材質や板厚と条件表が合わないと、部品が正常でも切断品質が落ちます。', steps: ['使っている切断条件と材質・板厚を確認する', '標準条件に戻して試し切りをお願いする', '差があれば焦点位置を調整する'], ref: 'サービス手順書 S-31' },
  gasEmpty: { name: 'アシストガスの残量不足・元栓', level: 1, parts: [], zone: 'gas', min: 5, why: 'ガスの圧力が足りないと、溶けた金属を吹き飛ばせません。', steps: ['加工を止める', '供給側の残圧と元栓を確認する', '残量が少なければ、いつもの手順で交換または補充する', '「シュー」という漏れ音があれば元栓を閉め、換気して連絡する'], ref: '取扱説明書 4-4「アシストガス」' },
  gasValve: { name: 'ガス圧力センサー・レギュレーターの不良', level: 3, parts: ['GAS-PRS', 'GAS-REG'], zone: 'gas', min: 60, why: '供給側の圧力が正常なのに機械側だけ低い場合に疑います。', steps: ['元栓を閉め、残圧を抜く', '主電源を遮断し、圧力センサーの出力とレギュレーターの設定を確認する', '不良側を交換し、漏れを検査する'], tools: ['テスター', '漏れ検知液', '施錠札'], ref: 'サービス手順書 S-61' },
  lanCable: { name: 'LANケーブル・ハブの接続不良', level: 1, parts: [], zone: 'net', min: 5, why: '物理的につながっていないと、設定が正しくてもファイルは届きません。', steps: ['機械の外側にあるLANケーブルが奥まで差さっているか見る', 'ハブのランプが点灯しているか見る', '事務所の別のPCから共有フォルダを開けるか確認する'], ref: '取扱説明書 8-1「ネットワーク」' },
  share: { name: '共有フォルダの権限・パスワードの変更', level: 2, parts: [], zone: 'net', min: 15, why: '事務所側のパスワード変更やPCの入れ替えで、機械から接続できなくなることがあります。', steps: ['リモート接続で、機械からサーバーへの応答を確認する', '保存されている接続情報を更新する', 'テストファイルを送り、開けることを確認する'], ref: '社内手順 IT-03' }
};

// お客様に案内してよい原因。会社が承認したものだけを書く。ここにない原因は level が 1 でも案内しない
const approvedL1 = ['lens', 'nozzle', 'gasEmpty', 'lanCable'];

// 確認項目。add: 原因ごとの加点・減点、min: 対応レベルの下限
const checks = {
  lensLook: { q: '保護レンズに焼けや曇りがありますか', options: [{ id: 'dirty', label: 'ある', add: { lens: 4, optics: -1, focus: -1 }}, { id: 'clean', label: 'ない', add: { lens: -6, optics: 2, nozzle: 1, focus: 1 }}] },
  lensChanged: { q: '保護レンズは交換済みですか', options: [{ id: 'no', label: 'まだ', add: { lens: 1 }}, { id: 'yes', label: '交換しても出る', add: { lens: -9, optics: 5 }, min: 2 }] },
  nozzleLook: { q: 'ノズルの穴に変形や付着物がありますか', options: [{ id: 'bad', label: 'ある', add: { nozzle: 5, focus: -1 }}, { id: 'ok', label: 'ない', add: { nozzle: -5, focus: 1 }}] },
  gas: { q: '供給側の圧力計は、いつもの値ですか', options: [{ id: 'low', label: 'いつもより低い', add: { gasEmpty: 6, gasValve: -3 }}, { id: 'ok', label: 'いつもと同じ', add: { gasEmpty: -7, gasValve: 4 }}] },
  otherPc: { q: '事務所の別のPCから共有フォルダを開けますか', options: [{ id: 'yes', label: '開ける', add: { share: 3, lanCable: 1 }}, { id: 'no', label: '開けない', add: { share: 2, lanCable: -1 }, min: 2 }] },
  lamp: { q: '機械につながるハブのランプは点灯していますか', options: [{ id: 'off', label: '消えている', add: { lanCable: 6, share: -3 }}, { id: 'on', label: '点灯している', add: { lanCable: -6, share: 2 }}] },
  material: { q: '材料や切断条件を変えたあとからですか', options: [{ id: 'yes', label: '変えたあとから', add: { focus: 5, nozzle: -1, lens: -1 }}, { id: 'no', label: '同じ条件で急に', add: { focus: -3, lens: 1, nozzle: 1 }}] }
};

// アラーム番号と現象。cand: 原因の候補と最初の点数
const alarms = [
  { code: 'D201', title: '保護レンズ温度上昇', cand: { lens: 5, optics: 2, nozzle: 1 }, checks: ['lensLook', 'lensChanged', 'nozzleLook'] },
  { code: 'D501', title: 'アシストガス圧力低下', cand: { gasEmpty: 4, gasValve: 2 }, checks: ['gas'] },
  { code: 'D801', title: '共有フォルダに接続できない', cand: { lanCable: 3, share: 3 }, checks: ['lamp', 'otherPc'] }
];
const symptoms = [
  { id: 'rough', label: '切断面が荒れる・バリが出る', cand: { nozzle: 4, lens: 3, focus: 3, gasEmpty: 1 }, checks: ['nozzleLook', 'lensLook', 'material'] },
  { id: 'file', label: '事務所からファイルが届かない', cand: { lanCable: 3, share: 4 }, checks: ['lamp', 'otherPc'] }
];

module.exports = { causes, approvedL1, checks, alarms, symptoms, recurDays: 90, recurCount: 2 };
