// 買い目を小窓(ピクチャー・イン・ピクチャー)で出す。投票アプリと行き来せずに金額を見ながら入力するため。
// - PC の Chrome など: Document Picture-in-Picture(普通の HTML を小窓に出す)
// - スマホ(Android Chrome・iPhone Safari): 買い目を canvas に描き、その映像を video の PiP で出す
//   (Web ページから他のアプリの上に重ねられるのは動画の PiP だけのため)
// - どちらも無い端末: 使えない旨を返す(呼び出し側でコピーを案内する)
// data = { raceId, title, closedAt(ISO), rows: [{ betType, combination, prob, amount }], total, anyHit }

const BOAT_COLORS = { 1: ['#FFFFFF', '#111111'], 2: ['#111111', '#FFFFFF'], 3: ['#D7263D', '#FFFFFF'], 4: ['#1E5BD7', '#FFFFFF'], 5: ['#F5C400', '#111111'], 6: ['#1E9E4A', '#FFFFFF'] };
const BET_LABELS = { win: '単勝', exacta: '2連単', trifecta: '3連単', quinella: '2連複', trio: '3連複' };
const MAX_ROWS = 10;

let current = null; // { mode: 'doc'|'video', data, win?, video?, canvas?, timer }

/** 小窓を出せる端末か */
export function pipSupport() {
  if ('documentPictureInPicture' in window) return 'doc';
  const v = document.createElement('video');
  if (document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function' && typeof HTMLCanvasElement.prototype.captureStream === 'function') return 'video';
  return null;
}

let stage = null; // 動画の PiP 用の canvas と video(使い回す)

/** 動画の PiP の下準備。レース画面を出したときに呼んでおく(Document PiP の端末では何もしない) */
export function preparePip() {
  if (stage) return stage;
  if (pipSupport() !== 'video') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 240;
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 480, 240);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  // iPhone は DOM に無い video を PiP にできないため、見えない形で置く
  video.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(video);
  video.srcObject = canvas.captureStream();
  video.play().catch(() => {});
  video.addEventListener('leavepictureinpicture', () => { if (current && current.video === video) stop(); });
  stage = { canvas, video };
  return stage;
}

/** 開いている小窓のレース(無ければ null) */
export function pipRaceId() {
  return current ? current.data.raceId : null;
}

/** 小窓を開く(ボタンを押したときに呼ぶ。ユーザー操作の中でないと開けない)。戻り値: 'doc'|'video'|null */
export async function openBetPip(data) {
  const mode = pipSupport();
  if (!mode) return null;
  // 小窓がもう出ていれば、閉じずに中身だけ差し替える(閉じてすぐ開き直すと失敗しやすい)
  if (current && ((current.mode === 'video' && document.pictureInPictureElement === current.video) || (current.mode === 'doc' && current.win && !current.win.closed))) {
    current.data = data;
    draw();
    return mode;
  }
  closeBetPip();
  if (mode === 'doc') {
    const win = await window.documentPictureInPicture.requestWindow({ width: 320, height: Math.min(560, 150 + Math.min(data.rows.length, MAX_ROWS) * 40) });
    current = { mode, data, win };
    win.addEventListener('pagehide', () => { if (current && current.win === win) stop(); });
  } else {
    // iPhone の Safari は、押した操作の中ですぐ requestPictureInPicture を呼ばないと開けない。
    // そのため映像の下準備(preparePip)を先に済ませ、ここでは待たずに呼ぶ
    const st = preparePip();
    current = { mode, data, canvas: st.canvas, video: st.video };
    draw();
    const opening = st.video.readyState >= 1
      ? st.video.requestPictureInPicture()
      : st.video.play().then(() => st.video.requestPictureInPicture());
    try {
      await opening;
    } catch (e) {
      current = null;
      throw e;
    }
  }
  draw();
  // 残り時間の表示を30秒ごとに直す
  current.timer = setInterval(draw, 30000);
  return mode;
}

/** 開いている小窓の中身を差し替える(予算・配分を変えたとき) */
export function updateBetPip(data) {
  if (!current || current.data.raceId !== data.raceId) return;
  current.data = data;
  draw();
}

export function closeBetPip() {
  if (!current) return;
  const c = current;
  stop();
  if (c.mode === 'doc' && c.win && !c.win.closed) c.win.close();
  if (c.mode === 'video' && document.pictureInPictureElement === c.video) document.exitPictureInPicture().catch(() => {});
}

function stop() {
  if (!current) return;
  clearInterval(current.timer);
  current = null;
}

function draw() {
  if (!current) return;
  if (current.mode === 'doc') drawDoc(current.win, current.data);
  else drawCanvas(current.canvas, current.data);
}

/** 締切までの残り(「あと12分」「締切済み」) */
function remainText(closedAt) {
  const min = Math.ceil((Date.parse(closedAt) - Date.now()) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min <= 0) return '締切済み';
  return min >= 60 ? `あと${Math.floor(min / 60)}時間${min % 60}分` : `あと${min}分`;
}

const yen = (n) => `${Math.round(n).toLocaleString('ja-JP')}円`;
const pct = (p) => `${(p * 100).toFixed(1)}%`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- Document PiP(HTML)

function drawDoc(win, d) {
  if (!win || win.closed) return;
  const doc = win.document;
  const boatHtml = (e) => {
    const [bg, fg] = BOAT_COLORS[e] || ['#ccc', '#000'];
    return `<span class="b" style="background:${bg};color:${fg}">${esc(e)}</span>`;
  };
  const rows = d.rows.slice(0, MAX_ROWS).map((r) => `<tr><td class="t">${esc(BET_LABELS[r.betType] || r.betType)}</td><td>${String(r.combination).split('-').map(boatHtml).join('<i>-</i>')}</td><td class="a">${esc(yen(r.amount))}</td></tr>`).join('');
  const more = d.rows.length > MAX_ROWS ? `<p class="m">ほか ${d.rows.length - MAX_ROWS}点</p>` : '';
  doc.title = d.title;
  doc.body.innerHTML = `<style>
    body{margin:0;font:15px/1.4 system-ui,sans-serif;background:#fff;color:#111}
    header{display:flex;justify-content:space-between;padding:8px 10px;background:#1b2a5c;color:#fff;font-weight:700}
    table{width:100%;border-collapse:collapse}td{padding:6px 10px;border-bottom:1px solid #e3e3e3}
    .t{color:#555;font-size:13px;white-space:nowrap}.a{text-align:right;font-weight:700;font-size:17px;white-space:nowrap}
    .b{display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;font-weight:700;border:1px solid #888;border-radius:3px}
    i{font-style:normal;color:#888;margin:0 1px}.m{margin:4px 10px;color:#555;font-size:13px}
    footer{display:flex;justify-content:space-between;padding:8px 10px;font-weight:700}
    small{display:block;padding:0 10px 8px;color:#777;font-size:11px}
  </style>
  <header><span>${esc(d.title)}</span><span>${esc(remainText(d.closedAt))}</span></header>
  <table>${rows}</table>${more}
  <footer><span>合計 ${esc(yen(d.total))}</span><span>どれか的中 ${esc(pct(d.anyHit))}</span></footer>
  <small>個人用の参考情報です。的中を保証しません。</small>`;
}

// ---------------------------------------------------------------- 動画の PiP(canvas に描く)

/** 動画の PiP に流す絵を canvas に描く(テストページ app/tests/pip.html からも使う) */
export function drawCanvas(canvas, d) {
  const W = 480;
  const rows = d.rows.slice(0, MAX_ROWS);
  const rowH = rows.length > 6 ? 44 : 56;
  const headH = 64;
  const footH = 64 + (d.rows.length > MAX_ROWS ? 32 : 0);
  // Android の PiP は縦横比 2.39 まで。高さを抑える
  const H = Math.min(Math.round(W * 2.3), headH + rows.length * rowH + footH);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d');
  const font = (px, bold) => `${bold ? '700 ' : ''}${px}px system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif`;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  // 見出し
  g.fillStyle = '#1b2a5c';
  g.fillRect(0, 0, W, headH);
  g.fillStyle = '#ffffff';
  g.textBaseline = 'middle';
  g.font = font(26, true);
  g.textAlign = 'left';
  g.fillText(d.title, 16, headH / 2);
  g.textAlign = 'right';
  g.font = font(24, true);
  g.fillText(remainText(d.closedAt), W - 16, headH / 2);
  // 買い目
  rows.forEach((r, i) => {
    const y = headH + i * rowH;
    const cy = y + rowH / 2;
    g.fillStyle = i % 2 ? '#f4f5f8' : '#ffffff';
    g.fillRect(0, y, W, rowH);
    g.textAlign = 'left';
    g.fillStyle = '#555555';
    g.font = font(20, false);
    g.fillText(BET_LABELS[r.betType] || r.betType, 16, cy);
    const size = rowH - 18;
    String(r.combination).split('-').forEach((e, k) => {
      const x = 100 + k * (size + 14);
      const [bg, fg] = BOAT_COLORS[e] || ['#ccc', '#000'];
      g.fillStyle = bg;
      g.fillRect(x, cy - size / 2, size, size);
      g.strokeStyle = '#888888';
      g.lineWidth = 2;
      g.strokeRect(x, cy - size / 2, size, size);
      g.fillStyle = fg;
      g.textAlign = 'center';
      g.font = font(size - 8, true);
      g.fillText(e, x + size / 2, cy + 1);
    });
    g.textAlign = 'right';
    g.fillStyle = '#111111';
    g.font = font(28, true);
    g.fillText(yen(r.amount), W - 16, cy);
  });
  // 合計
  let y = headH + rows.length * rowH;
  if (d.rows.length > MAX_ROWS) {
    g.textAlign = 'left';
    g.fillStyle = '#555555';
    g.font = font(20, false);
    g.fillText(`ほか ${d.rows.length - MAX_ROWS}点`, 16, y + 16);
    y += 32;
  }
  g.fillStyle = '#111111';
  g.fillRect(0, y, W, 2);
  g.textAlign = 'left';
  g.font = font(26, true);
  g.fillText(`合計 ${yen(d.total)}`, 16, y + 32);
  g.textAlign = 'right';
  g.font = font(22, false);
  g.fillText(`どれか的中 ${pct(d.anyHit)}`, W - 16, y + 32);
}
