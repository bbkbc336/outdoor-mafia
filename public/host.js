// 진행자 화면
'use strict';

const qp = new URLSearchParams(location.search);
const H = {
  code: null, token: null, view: null, online: false, tab: 'run', stream: null, busy: false,
  locDraft: null, settingsDirty: false,
};
const app = $('#app');

// 다른 기기에서 진행자 링크(/host?code=..&key=..)로 들어온 경우
if (qp.get('code') && qp.get('key')) {
  store.set('mafia:host:' + qp.get('code').toUpperCase(), qp.get('key'));
  store.set('mafia:hostlast', qp.get('code').toUpperCase());
  history.replaceState(null, '', '/host');
}
H.code = store.get('mafia:hostlast');
if (H.code) H.token = store.get('mafia:host:' + H.code);

function renderStart(err = '') {
  app.innerHTML = `<main>
    <h1>🎛 진행자</h1>
    <div class="card">
      <p>새 방을 만들면 방 코드와 입장 QR이 생깁니다. 이 휴대폰(또는 노트북)이 진행자 기기가 됩니다.</p>
      ${err ? `<p style="color:var(--bad);font-weight:700">${esc(err)}</p>` : ''}
      <button class="primary" id="create" style="margin-top:12px">새 방 만들기</button>
    </div>
    <p class="center small"><a href="/" style="color:var(--accent)">참가자 화면으로</a></p>
  </main>`;
  $('#create').onclick = async () => {
    const r = await postJSON('/api/rooms', {});
    if (!r.ok) return renderStart(r.error);
    H.code = r.code; H.token = r.hostToken;
    store.set('mafia:host:' + r.code, r.hostToken);
    store.set('mafia:hostlast', r.code);
    connect();
  };
}

function connect() {
  if (H.stream) H.stream.close();
  app.innerHTML = '<main><p class="muted center" style="margin-top:40vh">연결 중…</p></main>';
  H.stream = connectStream(H.code, H.token, {
    onState: (v) => {
      const prev = H.view; H.view = v;
      if (prev && prev.version === v.version && document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
        renderBars(); return; // 입력 중에는 화면을 다시 그리지 않음
      }
      if (prev && prev.version === v.version && H.tab !== 'run' && H.tab !== 'players') { renderBars(); return; }
      render();
    },
    onDenied: (msg) => { store.del('mafia:hostlast'); H.stream = null; renderStart(msg); },
    onKicked: (msg) => { store.del('mafia:hostlast'); H.stream = null; renderStart(msg); },
    onStatus: (on) => { if (H.online !== on) { H.online = on; renderBars(); } },
    host: true,
  });
}

async function act(action, extra = {}, okMsg) {
  if (!H.online) { toast('연결이 끊겨 있습니다.', 'bad'); return null; }
  if (H.busy) return null;
  H.busy = true;
  try {
    const r = await postJSON('/api/act', { code: H.code, token: H.token, action, ...extra });
    if (r.view) { syncClock(r.view); H.view = r.view; render(); }
    if (!r.ok) { toast(r.error, 'bad', 3500); return null; }
    if (okMsg) toast(okMsg, 'good');
    return r;
  } finally { H.busy = false; }
}

// ───────────── 화면 ─────────────
function renderBars() {
  const v = H.view, top = $('#topbar');
  if (!v || !top) return;
  top.innerHTML = `<span class="dot ${H.online ? '' : 'off'}"></span><span class="who">방 ${esc(v.code)} 진행 중 (${v.gameNo}판째)</span>
    <span class="chip">${esc(PHASE_NAME[v.phase])}${v.paused ? ' ⏸' : ''}</span>`;
}

function render() {
  const v = H.view;
  if (!v) return;
  const tabs = [['run', '진행'], ['players', `참가자 ${v.players.length}`], ['settings', '설정'], ['places', '장소·QR'], ['missions', `임무 ${v.missions.length || '자동'}`], ['log', '기록']];
  let body = '';
  if (H.tab === 'run') body = tabRun(v);
  if (H.tab === 'players') body = tabPlayers(v);
  if (H.tab === 'settings') body = tabSettings(v);
  if (H.tab === 'places') body = tabPlaces(v);
  if (H.tab === 'missions') body = tabMissions(v);
  if (H.tab === 'log') body = tabLog(v);
  const scrollY = window.scrollY;
  const html = `<div class="topbar" id="topbar"></div>
    ${!H.online ? '<div class="banner off">연결 끊김 — 재연결 중</div>' : ''}
    ${v.paused ? '<div class="banner pause">⏸ 일시 정지 중 — 참가자 행동이 모두 막혀 있습니다</div>' : ''}
    <div class="tabs">${tabs.map(([k, n]) => `<button class="${H.tab === k ? 'on' : ''}" data-tab="${k}">${n}</button>`).join('')}</div>
    <main>${body}</main>`;
  // 내용이 같으면 다시 그리지 않습니다(누르던 버튼·입력 중인 칸 유지).
  if (html === H.lastHtml && document.getElementById('topbar')) { renderBars(); return; }
  H.lastHtml = html;
  app.innerHTML = html;
  renderBars();
  window.scrollTo(0, scrollY);
}

function counts(v) {
  const ps = v.players;
  const c = (f) => ps.filter(f).length;
  return {
    total: ps.length,
    aliveM: c(p => p.role === 'mafia' && p.status === 'alive'),
    aliveC: c(p => p.role === 'citizen' && p.status === 'alive'),
    hidden: c(p => p.status === 'dead'),
    online: c(p => p.online),
  };
}

function tabRun(v) {
  const k = counts(v);
  const joinUrl = `${location.origin}/?room=${v.code}`;
  let main = '';
  const pauseBtn = v.phase !== 'lobby' && v.phase !== 'ended' && v.phase !== 'briefing'
    ? (v.paused ? '<button class="good" data-run="unpause">일시 정지 해제 (게임 재개)</button>' : '<button data-run="pause">일시 정지</button>') : '';

  if (v.phase === 'lobby') {
    setTimeout(loadGuideFiles, 1500); // 카드뉴스 이미지 공유용으로 미리 받아 둠
    const m = v.settings.mafiaCount, n = k.total;
    const okSetup = n >= 3 && m < n - m;
    const noTag = v.players.filter(p => !p.tag);
    main = `<div class="card hl center">
        <div class="phase">입장 받는 중</div>
        <div class="big" style="font-size:44px;letter-spacing:6px">${esc(v.code)}</div>
        <div class="qrbox"><img src="/qr.svg?text=${encodeURIComponent(joinUrl)}" alt="입장 QR"></div>
        <p class="small muted" style="word-break:break-all">${esc(joinUrl)}</p>
        <button class="primary" data-run="shareJoin">💬 카톡으로 초대 보내기</button>
        <p class="small muted" style="margin-top:6px">입장 링크와 규칙 카드뉴스 링크가 함께 가요</p>
        <div class="row" style="gap:8px;margin-top:8px;justify-content:center;flex-wrap:wrap">
          <button class="sm" data-run="shareCards">🖼 카드뉴스 이미지 보내기</button>
          <button class="sm" data-run="copyJoin">링크 복사</button>
          <a class="sm" href="/guide?room=${esc(v.code)}" target="_blank" rel="noopener" style="color:var(--accent);align-self:center">카드뉴스 보기</a>
        </div>
      </div>
      <div class="grid2"><div class="stat"><b>${n}</b>입장</div><div class="stat"><b>${v.players.filter(p => p.ready).length}</b>준비</div></div>
      <div class="card"><p>배정 예정: 마피아 <b>${m}</b>명 · 시민 <b>${Math.max(0, n - m)}</b>명 <button class="sm" data-tab="settings">변경</button></p>
        ${okSetup ? '' : `<p style="color:var(--warn)">${n < 3 ? '최소 3명이 필요합니다.' : '마피아는 시민보다 적어야 합니다.'}</p>`}
        ${noTag.length ? `<p style="color:var(--warn)">🏷 등 QR 미연결 ${noTag.length}명: ${noTag.map(p => esc(p.name)).join(', ')}</p>
          <button data-run="assignTags" style="margin-bottom:10px">남은 번호 자동 배정</button>
          <p class="small muted">자동 배정 후 참가자 화면에 뜬 번호의 등 QR을 나눠 주세요.</p>` : (n ? '<p style="color:var(--good)">🏷 모두 등 QR 연결 완료</p>' : '')}
        <button class="primary" data-run="assign" ${okSetup && !noTag.length ? '' : 'disabled'}>역할 무작위 배정</button>
        <p class="small muted">참가자는 입장한 뒤 자기 등 QR을 찍어 연결하고 등에 붙입니다.</p>
      </div>`;
  } else if (v.phase === 'briefing') {
    const acked = v.players.filter(p => p.ack).length;
    main = `<div class="card hl"><div class="phase">역할 확인 중</div>
        <p class="big">${acked} / ${k.total}명 확인</p>
        <p class="small muted">아직: ${v.players.filter(p => !p.ack).map(p => esc(p.name)).join(', ') || '없음'}</p>
        <div class="btns"><button class="primary" data-run="start">게임 시작</button><button data-run="assign">역할 다시 배정</button></div></div>`;
  } else if (v.phase === 'active') {
    const pr = v.progress;
    main = `<div class="card hl"><div class="phase">활동 중</div>
        <div class="row" style="margin-top:6px"><b>시민 임무 ${pr.done}/${pr.total} (${pr.pct}%)</b><span class="muted small" style="flex:0;white-space:nowrap">목표 ${pr.goal}%</span></div>
        <div class="progress" style="margin-top:8px"><div style="width:${Math.min(100, pr.pct)}%"></div></div></div>
      <div class="grid2"><div class="stat"><b style="color:var(--bad)">${k.aliveM}</b>생존 마피아</div><div class="stat"><b style="color:var(--blue)">${k.aliveC}</b>생존 시민</div>
        <div class="stat"><b>${k.hidden}</b>미발견 사망</div><div class="stat"><b>${k.online}/${k.total}</b>접속</div></div>
      <div class="btns" style="margin-top:12px"><button data-run="meeting">📢 회의 강제 소집</button></div>`;
  } else if (['gathering', 'discussion'].includes(v.phase)) {
    const m = v.meeting || {};
    main = `<div class="card hl"><div class="phase">${v.phase === 'gathering' ? '회의 집결' : '토론'}</div>
        <p>${m.trigger === 'report' ? `🚨 ${esc(m.by)} → ${who(v, m.body)} 신고${m.where ? ` (📍 ${esc(m.where)})` : ''}` : m.trigger === 'emergency' ? `📢 ${esc(m.by)} 긴급회의` : '📢 진행자 소집'}</p>
        <p>공개된 탈락자: <b>${(m.revealed || []).map(n => who(v, n)).join(', ') || '없음'}</b></p>
        <p class="small muted">집결 장소: ${esc(m.place)}</p>
        ${v.phaseEndsAt ? `${v.phase === 'gathering' ? '<p class="small muted">시간이 되면 자동으로 토론이 시작됩니다</p>' : ''}<div class="timer" data-until="${v.phaseEndsAt}" ${v.paused ? `data-frozen="${v.remainMs}"` : ''}></div>` : ''}</div>
      <div class="btns">${v.phase === 'gathering'
        ? '<button class="primary" data-run="discussion">모두 모였음 → 토론 시작</button><button data-run="vote">토론 없이 바로 투표</button>'
        : '<button class="primary" data-run="vote">지금 투표 시작</button><button data-run="extend">토론 1분 연장</button>'}</div>
      ${v.phase === 'gathering' && m.arrive ? `<p class="small muted">도착 확인 <b>${m.arrive.count}/${m.arrive.total}명</b>${m.arrive.waiting.length ? ` · 아직: ${m.arrive.waiting.map(esc).join(', ')}` : ''} (모두 도착하면 자동으로 토론 시작)</p>` : ''}
      ${v.phase === 'discussion' && m.discuss ? `<p class="small muted">참가자 진행 투표: 투표로 넘어가기 <b>${m.discuss.vote}/${m.discuss.needVote}</b>(전원) · 1분 추가 <b>${m.discuss.extend}/${m.discuss.needExtend}</b>(70%) · 시간 추가 ${m.discuss.extends}/${m.discuss.maxExtend}번 씀</p>` : ''}`;
  } else if (v.phase === 'voting') {
    const vt = v.vote || { cast: 0, eligible: 0, ballots: [] };
    main = `<div class="card hl"><div class="phase">투표 중</div>
        <div class="timer" data-until="${v.phaseEndsAt}" ${v.paused ? `data-frozen="${v.remainMs}"` : ''}></div>
        <p class="big center">${vt.cast} / ${vt.eligible}명 투표</p>
        <p class="small muted">미투표: ${vt.ballots.filter(b => !b.voted).map(b => esc(b.name)).join(', ') || '없음'}</p></div>
      <button data-run="closeVote">지금 투표 마감</button>`;
  } else if (v.phase === 'result') {
    const r = v.lastResult || {};
    main = `<div class="card hl"><div class="phase">투표 결과</div><p class="big" style="font-size:24px">${esc(r.why)}</p>
        ${r.ejected ? `<p>추방된 사람의 정체: ${who(v, r.ejected)}${r.ejectedRole ? '' : ' <span class="small muted">(참가자에게는 공개 안 됨)</span>'}</p>` : ''}
        <ul class="list">${(r.tally || []).map(t => `<li><span class="name">${esc(t.name)}</span><b>${t.count}표</b></li>`).join('')}
        <li><span class="name">건너뛰기</span><b>${r.skip}</b></li><li><span class="name muted">미투표</span>${r.noVote}</li></ul>
        ${v.phaseEndsAt ? `<p class="small muted" style="margin-bottom:0">자동 재개까지</p><div class="timer" data-until="${v.phaseEndsAt}" ${v.paused ? `data-frozen="${v.remainMs}"` : ''}></div>` : ''}</div>
      <button class="primary" data-run="resume">▶ ${v.phaseEndsAt ? '지금 바로 ' : ''}활동 재개</button>`;
  } else if (v.phase === 'ended') {
    const e = v.end || {};
    main = `<div class="card hl center"><div class="phase">게임 종료</div>
        <div class="big">${e.winner === 'citizen' ? '🎉 시민 승리' : e.winner === 'mafia' ? '🔪 마피아 승리' : '⏹ 진행자 종료'}</div><p>${esc(e.reason)}</p></div>
      <button class="primary" data-run="newGame">같은 참가자로 새 게임 준비</button>`;
  }

  const dangerZone = v.phase !== 'lobby' ? `<div class="card"><h3>관리</h3><div class="btns">
      ${pauseBtn}
      ${v.phase !== 'ended' && v.phase !== 'briefing' ? '<button class="danger" data-run="end">게임 종료 (진행자 종료로 기록)</button>' : ''}
      ${v.phase !== 'ended' ? '<button class="ghostbtn" data-run="newGame">게임 초기화 → 대기 화면</button>' : ''}
    </div><p class="small muted">사망 오처리 복구·임무 수동 완료는 일시 정지 후 참가자 탭에서 합니다.</p></div>` : '';
  // 큰 화면(TV·노트북·빔프로젝터): 공개 정보만 크게 보여 주고 소리·음성으로 안내
  const bigScreen = `<div class="card"><h3>📺 큰 화면</h3>
    <p class="small muted">TV나 노트북에 띄워 두면 입장 QR, 진행률, 회의·투표 시간을 크게 보여 주고 소리·음성으로 안내합니다. 역할 같은 비밀은 나오지 않습니다.</p>
    <div class="row"><a class="btn" href="/screen?room=${v.code}" target="_blank">이 기기에서 열기</a><button class="sm" data-run="copyScreen">다른 기기용 링크 복사</button></div></div>`;
  return main + deadCard(v) + bigScreen + dangerZone + `<details class="card"><summary style="font-weight:800;cursor:pointer">다른 기기에서 진행하기</summary>
    <p class="small muted">이 링크를 연 기기도 진행자가 됩니다. 참가자에게 보여 주지 마세요.</p>
    <button class="sm" data-run="copyHost">진행자 링크 복사</button>
    <p class="small muted" style="margin-top:14px">완전히 새 방이 필요하면:</p>
    <button class="sm" data-run="newRoom">이 기기에서 새 방 만들기</button></details>`;
}

// 진행자만 보는 탈락자 정체: 이름 옆에 시민·마피아 표시(참가자 화면에는 나오지 않음)
function who(v, name) {
  const p = (v.players || []).find(x => x.name === name);
  return `${esc(name)}${p && p.role ? ` <span class="chip ${p.role}">${ROLE_NAME[p.role]}</span>` : ''}`;
}
function deadCard(v) {
  if (!v.startedAt && !['active', 'gathering', 'discussion', 'voting', 'result', 'ended'].includes(v.phase)) return '';
  const out = (v.players || []).filter(p => p.status && p.status !== 'alive');
  if (!out.length) return '';
  const order = { dead: 0, deadRevealed: 1, ejected: 2 };
  return `<div class="card"><h3 style="margin:0 0 6px">탈락자 정체 <span class="small muted">(진행자만 보임)</span></h3>
    <ul class="list">${out.slice().sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3)).map(p => `<li><span class="name">${esc(p.name)}</span>
      <span class="chip ${p.role}">${ROLE_NAME[p.role] || '?'}</span><span class="chip ${p.status === 'dead' ? 'warn' : 'dead'}">${STATUS_NAME[p.status] || p.status}</span></li>`).join('')}</ul></div>`;
}
const STATUS_NAME = { alive: '생존', dead: '미발견 사망', deadRevealed: '사망(공개)', ejected: '추방' };
function tabPlayers(v) {
  const fixable = v.paused && v.phase !== 'ended' && v.phase !== 'lobby' && v.phase !== 'briefing';
  return `${!fixable && v.phase !== 'lobby' ? '<p class="small muted">오류 수정 버튼은 일시 정지 중에만 나타납니다.</p>' : ''}
  <table class="ptable">${v.players.map(p => {
    const task = p.task ? `${p.tasksDone}/${p.tasksTotal} · 현재: ${esc(p.task.loc)}${p.task.type === 'carry' ? '→' + esc(p.task.loc2) : ''}${p.task.type === 'game' ? ` ${GAME_NAME[p.task.game] || ''}${p.task.step === 1 ? ' (하는 중)' : ''}` : ''}` : (p.tasksTotal ? `${p.tasksDone}/${p.tasksTotal} 완료` : '');
    return `<tr><td>
      <div class="row" style="gap:6px"><span class="dot ${p.online ? '' : 'off'}" style="flex:0 0 12px"></span>
      <b style="flex:1">${esc(p.name)}</b>
      ${p.role ? `<span class="chip ${p.role}" style="flex:0">${ROLE_NAME[p.role]}</span>` : ''}
      ${v.phase !== 'lobby' ? `<span class="chip ${p.status === 'alive' ? 'alive' : 'dead'}" style="flex:0">${STATUS_NAME[p.status]}</span>` : p.ready ? '<span class="pill ready" style="flex:0">✔ 준비 완료</span>' : '<span class="pill wait" style="flex:0">준비 중</span>'}</div>
      <div class="small muted">복구 코드 <span class="kbd">${esc(p.recovery)}</span> · 이름표 ${p.tag ? `<span class="kbd">${String(p.tag).padStart(2, '0')}</span>` : '<b style="color:var(--warn)">미연결</b>'} ${task ? '· 임무 ' + task : ''}</div>
      <div class="acts">
        ${v.phase === 'lobby' ? `<button class="sm" data-pact="setTag" data-id="${p.id}" data-name="${esc(p.name)}" data-tag="${p.tag || ''}">이름표 번호</button><button class="sm" data-pact="kick" data-id="${p.id}" data-name="${esc(p.name)}">내보내기</button>` : ''}
        ${fixable && p.status !== 'alive' ? `<button class="sm good" data-pact="revive" data-id="${p.id}" data-name="${esc(p.name)}">생존으로 복구</button>` : ''}
        ${fixable && p.status === 'alive' ? `<button class="sm" data-pact="setDead" data-id="${p.id}" data-name="${esc(p.name)}">사망 처리</button>` : ''}
        ${fixable && p.task ? `<button class="sm" data-pact="completeTask" data-id="${p.id}" data-name="${esc(p.name)}">현재 임무 완료 처리</button>` : ''}
      </div></td></tr>`;
  }).join('') || '<tr><td class="muted">아직 입장한 사람이 없습니다.</td></tr>'}</table>`;
}

const SETTING_FIELDS = [
  ['mafiaCount', '마피아 수', '명'], ['tasksPerPlayer', '1인당 임무 수', '개'], ['taskGoalPct', '시민 임무 승리 목표', '%'],
  ['killCooldown', '암살 대기시간', '초'], ['startProtect', '시작 직후 암살 보호', '초'], ['resumeProtect', '회의 후 암살 보호', '초'],
  ['emergencyTotal', '긴급회의 횟수 (모두 합쳐서)', '회'], ['emergencyCooldown', '긴급회의 대기 (시작·재개 후)', '초'],
  ['gatherSec', '회의 집결 제한 (0=직접 시작)', '초'], ['discussionSec', '토론 시간', '초'], ['voteSec', '투표 시간', '초'],
  ['resultSec', '투표 결과 후 자동 재개 (0=직접 재개)', '초'],
];
function tabSettings(v) {
  const s = v.settings, locked = v.phase !== 'lobby';
  return `${locked ? '<div class="card">설정은 대기 단계에서만 바꿀 수 있습니다. 바꾸려면 새 게임을 준비하세요.</div>' : ''}
  <form id="setForm" class="card">
    <div class="grid2">${SETTING_FIELDS.map(([key, label, unit]) => `<div><label>${label} (${unit})</label><input type="number" inputmode="numeric" name="${key}" value="${s[key]}" ${locked ? 'disabled' : ''}></div>`).join('')}</div>
    <label>회의 집결 장소</label><input name="gatherPlace" value="${esc(s.gatherPlace)}" ${locked ? 'disabled' : ''}>
    <label class="check"><input type="checkbox" name="revealEjectedRole" ${s.revealEjectedRole ? 'checked' : ''} ${locked ? 'disabled' : ''}> 추방된 사람의 역할 공개</label>
    <label class="check"><input type="checkbox" name="keepAwake" ${s.keepAwake !== false ? 'checked' : ''} ${locked ? 'disabled' : ''}> 게임 중 참가자 화면 켜 두기 (회의 알림을 놓치지 않게, 배터리 조금 더 씀)</label>
    <label class="check"><input type="checkbox" name="killByScan" ${s.killByScan ? 'checked' : ''} ${locked ? 'disabled' : ''}> 암살은 상대 등 QR을 직접 찍어야 함 (손 닿는 거리에서만 가능, 이름 목록으로는 암살 불가)</label>
    ${locked ? '' : '<button class="primary" style="margin-top:12px">설정 저장</button>'}
  </form>
  <div class="card"><h3>설정 파일</h3>
    <p class="small muted">설정·장소 이름·임무를 파일로 저장해 두고, 다음 방에서 불러오면 그대로 준비됩니다. 장소 번호도 그대로라 인쇄해 둔 QR을 계속 씁니다.</p>
    <div class="row"><button data-run="exportSetup">💾 파일로 저장</button>
      ${locked ? '' : '<button data-run="importSetup">📂 불러오기</button>'}</div>
    <input type="file" id="setupFile" accept=".json,application/json" style="display:none">
  </div>
  <div class="card small muted">기본값은 약 40명·1시간(20~25분짜리 두 판) 기준입니다: 마피아 5명, 1인당 임무 3개, 목표 80%, 암살 대기 60초, 토론 120초, 집결 180초. 현장 시험 후 조정하세요.</div>`;
}

// 장소 QR 번호(01~10) 고르기. 다른 장소가 쓰는 번호에는 '(사용 중: 장소 이름)'을 붙여 보여 줍니다.
function locNoOptions(no, i) {
  const usedBy = new Map();
  H.locDraft.forEach((x, j) => { if (j !== i && x.no) usedBy.set(Number(x.no), x.name || `장소 ${j + 1}`); });
  return Array.from({ length: 10 }, (_, k) => k + 1).map(n => `<option value="${n}" ${Number(no) === n ? 'selected' : ''}>QR ${String(n).padStart(2, '0')}번${usedBy.has(n) ? ` (사용 중: ${esc(usedBy.get(n))})` : ''}</option>`).join('');
}
const nextFreeNo = () => { const used = new Set(H.locDraft.map(x => Number(x.no))); for (let n = 1; n <= 10; n++) if (!used.has(n)) return n; return null; };

// 장소 사진: 저장된 장소만(장소 id가 있어야 함). 사진은 참가자 임무 카드에 나와 장소를 찾기 쉽게 합니다.
function locPhotoRow(v, l) {
  const saved = l.id && v.locations.find(x => x.id === l.id);
  if (!saved) return '<p class="small muted" style="margin:6px 0 0">📷 장소를 저장하면 사진을 넣을 수 있어요.</p>';
  const name = esc(saved.name);
  return `<div class="locphoto-row">
    ${saved.photo ? `<img class="locthumb" src="/api/photo?code=${v.code}&loc=${saved.id}&v=${saved.photo}" alt="${name} 사진">` : '<div class="locthumb empty" aria-hidden="true">📷</div>'}
    <div class="locphoto-btns">
      <label class="btn sm">${saved.photo ? '사진 바꾸기' : '📷 장소 사진 넣기'}<input type="file" accept="image/*" data-photo="${saved.id}" class="visually-hidden"></label>
      ${saved.photo ? `<button class="sm ghostbtn" data-photo-del="${saved.id}" aria-label="${name} 사진 지우기">사진 지우기</button>` : ''}
    </div></div>`;
}

// 휴대폰 사진은 크므로 긴 쪽 960px JPEG로 줄여 올립니다(보통 100KB 안팎). 사진 방향(EXIF)도 바로잡습니다.
async function shrinkPhoto(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) {
    src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); });
  }
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  for (const [max, q] of [[960, 0.72], [800, 0.62], [640, 0.55]]) {
    const k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 400000) return url;
  }
  throw new Error('사진이 너무 큽니다.');
}
async function sendLocPhoto(loc, data) {
  if (!H.online) { toast('연결이 끊겨 있습니다.', 'bad'); return; }
  const r = await postJSON('/api/photo', { code: H.code, token: H.token, loc, data });
  if (r.view) { syncClock(r.view); H.view = r.view; renderKeepDraft(); }
  if (!r.ok) return toast(r.error || '사진을 올리지 못했습니다.', 'bad', 3500);
  toast(data ? '장소 사진을 넣었습니다. 참가자 임무 카드에 나옵니다.' : '장소 사진을 지웠습니다.', 'good');
}
document.addEventListener('change', async (e) => {
  const inp = e.target.closest && e.target.closest('input[data-photo]');
  if (!inp || !inp.files || !inp.files[0]) return;
  if (H.locDraft) syncLocDraft();
  toast('사진을 올리는 중…', '', 6000);
  try { await sendLocPhoto(inp.dataset.photo, await shrinkPhoto(inp.files[0])); } catch (_) { toast('사진을 읽지 못했습니다. 다른 사진으로 해 보세요.', 'bad'); }
  inp.value = '';
});

function tabPlaces(v) {
  const locked = v.phase !== 'lobby';
  if (!H.locDraft || locked) H.locDraft = structuredClone(v.locations);
  const printBase = `/print?code=${v.code}&token=${encodeURIComponent(H.token)}`;
  return `<div class="card"><h3>QR 출력</h3><div class="btns">
      <a class="btn primary" href="${printBase}&what=all" target="_blank">🖨 전체 출력 (입장·장소·이름표)</a></div>
      <div class="printgrid"><a class="btn" href="${printBase}&what=places" target="_blank"><b>장소 QR</b><small>이 방의 장소 이름</small></a><a class="btn" href="${printBase}&what=places&bw=1" target="_blank"><b>장소 QR 흑백용</b><small>흰 바탕, 토너 절약</small></a><a class="btn wide" href="${printBase}&what=players" target="_blank"><b>이름표 QR</b><small>입장한 사람 이름</small></a></div>
      <p class="small muted">장소 QR은 번호(01, 02…)로 고정이라 이름을 바꿔도 다시 출력할 필요가 없습니다.</p></div>
    <div class="card"><h3>이름이 정해지기 전에 미리 출력</h3>
      <p class="small muted">번호만 찍힌 QR입니다. 방 코드가 들어가지 않아 다음 행사에도 그대로 씁니다.</p>
      <div class="printgrid">
        <a class="btn" href="${printBase}&what=blankPlaces&n=10" target="_blank"><b>장소 01~10</b><small>A4 한 장에 1곳</small></a>
        <a class="btn" href="${printBase}&what=blankPlaces&n=10&bw=1" target="_blank"><b>장소 01~10 흑백용</b><small>흰 바탕, 토너 절약</small></a>
        <a class="btn" href="${printBase}&what=bodyTags&n=60" target="_blank"><b>등 QR 01~60</b><small>A4 가로 한 장에 2명</small></a>
        <a class="btn" href="${printBase}&what=bodyTags&n=60&bw=1" target="_blank"><b>등 QR 흑백용</b><small>흰 바탕, 토너 절약</small></a>
        <a class="btn" href="${printBase}&what=blankTags&n=60&side=front" target="_blank"><b>이름표 앞면</b><small>양면 인쇄용</small></a>
        <a class="btn" href="${printBase}&what=blankTags&n=60&side=back" target="_blank"><b>이름표 뒷면</b><small>양면 인쇄용</small></a>
        <a class="btn wide" href="${printBase}&what=blankTags&n=60" target="_blank"><b>이름표 01~60</b><small>앞뒤 나란히, 접어서</small></a>
      </div>
      <p class="small muted">등 QR은 A4를 가로로 한 장에 두 사람씩 나옵니다(한 사람당 한 장, 01~60번은 30장. 인원이 적으면 필요한 쪽만 인쇄하세요). 일반 종이에 인쇄해 점선을 따라 자르고, QR 위아래 띠에 테이프를 붙여 <b>등</b>에 고정하세요(QR 위로는 테이프를 붙이지 마세요. 반사돼 안 찍혀요). 참가자는 등에 붙이기 전에 자기 QR을 먼저 찍어 연결합니다. 목걸이 이름표와 번호가 같아서 둘 중 무엇을 찍어도 같은 사람으로 인식됩니다.</p>
      <p class="small muted">이름표는 한 줄에 같은 사람의 <b>앞면(이름 칸)과 뒷면(💀 사망 + QR)</b>이 나란히 나와 A4 한 장에 2명입니다. 한 면만 인쇄해 바깥 점선을 자르고, 가운데 노란 점선에서 반으로 접으면 됩니다(01~60번은 30장, 인원이 적으면 필요한 쪽만 인쇄). 양면 프린터가 있으면 '이름표 앞면'과 '이름표 뒷면'을 따로 뽑아 양면으로 인쇄하세요.</p>
      <p class="small muted">장소 QR은 01~10번으로 고정입니다. 10장을 한 번 뽑아 두면 모든 방·행사에서 그대로 씁니다. 장소를 5곳만 쓰면 01~05번만 붙이면 됩니다. 참가자는 입장 후 자기 등 QR을 찍어 연결합니다.</p></div>
    ${locked ? '<div class="card">장소는 대기 단계에서만 바꿀 수 있습니다.</div>' : ''}
    <div id="locs">${H.locDraft.map((l, i) => `<div class="locedit" data-i="${i}">
      <div class="row"><input data-f="name" value="${esc(l.name)}" placeholder="장소 ${i + 1}" ${locked ? 'disabled' : ''} style="flex:3">
        <select data-f="no" aria-label="${esc(l.name || '장소 ' + (i + 1))}에 쓸 장소 QR 번호" ${locked ? 'disabled' : ''} class="locno">${locNoOptions(l.no, i)}</select>
        ${locked ? '' : `<button class="sm" data-loc="del" data-i="${i}" style="flex:0" ${H.locDraft.length <= 1 ? 'disabled' : ''}>삭제</button>`}</div>
      ${locPhotoRow(v, l)}
      <label class="check"><input type="checkbox" data-f="item" ${l.item ? 'checked' : ''} ${locked ? 'disabled' : ''}> 물품 출발지 (운반할 물건 비치)</label>
      <label class="check"><input type="checkbox" data-f="box" ${l.box ? 'checked' : ''} ${locked ? 'disabled' : ''}> 도착 상자 비치</label>
      <label class="check"><input type="checkbox" data-f="hasSign" ${l.sign ? 'checked' : ''} ${locked ? 'disabled' : ''}> 현장 보고 표지 있음</label>
      ${l.sign ? `<input data-f="q" value="${esc(l.sign.question)}" placeholder="질문 (예: 카드 색은?)" ${locked ? 'disabled' : ''} style="margin-top:6px">
        <input data-f="opts" value="${esc(l.sign.options.join(', '))}" placeholder="선택지 (쉼표로 구분)" ${locked ? 'disabled' : ''} style="margin-top:6px">
        <input data-f="ans" value="${esc(l.sign.answer)}" placeholder="정답 (선택지 중 하나)" ${locked ? 'disabled' : ''} style="margin-top:6px">` : ''}
    </div>`).join('')}</div>
    ${locked ? '' : `<div class="btns"><button data-loc="add" ${H.locDraft.length >= 10 ? 'disabled' : ''}>+ 장소 추가 (${H.locDraft.length}/10곳)</button><button class="primary" data-loc="save">장소 저장</button></div>
    <p class="small muted">장소는 1~10곳. 장소마다 붙일 장소 QR 번호(01~10)를 골라 주세요. 번호는 장소끼리 겹치면 안 되고, 저장하면 QR 번호 순서로 정리됩니다. 장소를 지워도 다른 장소의 번호는 그대로입니다.</p>
    <p class="small muted">운반 임무는 '물품 출발지'에서 다른 장소의 '도착 상자'로 갑니다. 출발지와 상자가 모두 있어야 배정됩니다.</p>`}`;
}

const MTYPE = { game: '미니게임', visit: '방문 점검 (QR만)', report: '현장 보고 (표지 필요)', carry: '물품 운반 (물건 필요)' };
function tabMissions(v) {
  const locked = v.phase !== 'lobby';
  if (!H.misDraft || locked) H.misDraft = structuredClone(v.missions);
  const d = H.misDraft, per = v.settings.tasksPerPlayer;
  const dis = locked ? 'disabled' : '';
  const locOpts = (sel) => `<option value="">장소 선택</option>` + v.locations.map(l => `<option value="${esc(l.id)}" ${l.id === sel ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  const head = d.length
    ? `<p>등록된 임무 <b>${d.length}개</b> 중에서 한 사람에게 <b>${per}개</b>씩, 사람마다 다른 순서로 배정합니다.</p>
       ${d.length < per ? `<p class="small muted">1인당 임무 수(${per}개)가 목록(${d.length}개)보다 많아 목록을 반복해 ${per}개씩 배정합니다.</p>` : ''}`
    : '<p>임무 목록이 비어 있어 <b>장소마다 미니게임을 무작위로 배정</b>합니다. 장소에는 QR만 두면 됩니다. 직접 정하려면 임무를 추가하세요.</p>';
  return `${locked ? '<div class="card">임무는 대기 단계에서만 바꿀 수 있습니다.</div>' : ''}
    <div class="card">${head}<p class="small muted">장소를 먼저 장소·QR 탭에서 저장해야 여기에서 고를 수 있습니다.</p></div>
    <div id="missions">${d.map((m, i) => `<div class="locedit" data-mi="${i}">
      <div class="row"><b style="flex:0;white-space:nowrap">${i + 1}.</b>
        <select data-m="type" ${dis} style="flex:2">${Object.entries(MTYPE).map(([k, n]) => `<option value="${k}" ${m.type === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
        ${locked ? '' : `<button class="sm" data-mis="del" data-i="${i}" style="flex:0">삭제</button>`}</div>
      <input data-m="title" value="${esc(m.title || '')}" placeholder="임무 이름 (선택, 예: 소화기 점검)" ${dis} style="margin-top:8px">
      <label>${m.type === 'carry' ? '출발 장소' : '장소'}</label><select data-m="loc" ${dis}>${locOpts(m.loc)}</select>
      ${m.type === 'carry' ? `<label>도착 장소</label><select data-m="loc2" ${dis}>${locOpts(m.loc2)}</select>` : ''}
      ${m.type === 'game' ? `<label>게임</label><select data-m="game" ${dis}><option value="random">🎲 무작위 (사람마다 다름)</option>${Object.entries(GAME_NAME).map(([k, n]) => `<option value="${k}" ${m.game === k ? 'selected' : ''}>${n}</option>`).join('')}</select>` : ''}
      <input data-m="desc" value="${esc(m.desc || '')}" placeholder="참가자에게 보일 안내 (선택, 예: 빨간 공 하나를 옮기세요)" ${dis} style="margin-top:8px">
      ${m.type === 'report' ? `<input data-m="q" value="${esc((m.q && m.q.question) || '')}" placeholder="질문 (예: 표지판의 그림은?)" ${dis} style="margin-top:8px">
        <input data-m="opts" value="${esc(((m.q && m.q.options) || []).join(', '))}" placeholder="선택지 (쉼표로 구분)" ${dis} style="margin-top:8px">
        <input data-m="ans" value="${esc((m.q && m.q.answer) || '')}" placeholder="정답 (선택지 중 하나)" ${dis} style="margin-top:8px">` : ''}
    </div>`).join('')}</div>
    <div class="card small"><a href="/practice" target="_blank" style="color:var(--accent)">🎮 미니게임 10종 미리 해 보기 (연습 페이지)</a></div>
    ${locked ? '' : `<div class="btns"><button data-mis="add">+ 임무 추가</button>
      <button data-mis="fill">장소마다 미니게임 채우기</button>
      <button class="primary" data-mis="save">임무 저장</button>
      ${d.length ? '<button class="ghostbtn" data-mis="clear">목록 비우기 (자동 배정으로)</button>' : ''}</div>
      <p class="small muted">현장 보고 임무의 정답은 QR 인쇄 페이지의 정답표에도 나옵니다. 저장하지 않고 다른 탭으로 가면 고친 내용이 사라집니다.</p>`}`;
}
function syncMisDraft() {
  document.querySelectorAll('[data-mi]').forEach(el => {
    const m = H.misDraft[Number(el.dataset.mi)];
    const g = (f) => el.querySelector(`[data-m="${f}"]`);
    m.type = g('type').value; m.title = g('title').value; m.loc = g('loc').value; m.desc = g('desc').value;
    if (g('loc2')) m.loc2 = g('loc2').value;
    if (g('game')) m.game = g('game').value;
    if (g('q')) m.q = { question: g('q').value, options: g('opts').value.split(',').map(x => x.trim()).filter(Boolean), answer: g('ans').value.trim() };
  });
}
function defaultMissions(v) {
  const out = [];
  // 장소마다 미니게임 임무 하나씩. 게임 종류는 '무작위'라 사람마다·판마다 다른 게임이 나옵니다
  // (예전에는 장소마다 게임을 고정해 같은 장소에서는 늘 같은 게임이 나왔음).
  v.locations.forEach((l) => out.push({ type: 'game', loc: l.id, game: 'random', title: '', desc: '' }));
  return out;
}
function renderKeepMis() { const d = H.misDraft; render(); H.misDraft = d; }

// 저장한 것과 화면의 초안이 다른지(탭을 옮길 때 저장 안 한 변경 확인용)
const locKey = (ls) => JSON.stringify((ls || []).map(l => [l.id || '', String(l.name || '').trim(), Number(l.no) || 0, !!l.item, !!l.box,
  l.sign ? [String(l.sign.question || '').trim(), (l.sign.options || []).join(','), String(l.sign.answer || '').trim()] : null]));
const misKey = (ms) => JSON.stringify((ms || []).map(m => [m.id || '', m.type, m.loc || '', m.loc2 || '', m.game || '', String(m.title || '').trim(), String(m.desc || '').trim(),
  m.q ? [String(m.q.question || '').trim(), (m.q.options || []).join(','), String(m.q.answer || '').trim()] : null]));
function placesDirty(v) {
  if (H.tab !== 'places' || !H.locDraft || v.phase !== 'lobby' || !document.querySelector('.locedit')) return false;
  syncLocDraft();
  return locKey(H.locDraft) !== locKey(v.locations);
}
function missionsDirty(v) {
  if (H.tab !== 'missions' || !H.misDraft || v.phase !== 'lobby') return false;
  syncMisDraft();
  return misKey(H.misDraft) !== misKey(v.missions);
}

function syncLocDraft() {
  document.querySelectorAll('.locedit').forEach(el => {
    const l = H.locDraft[Number(el.dataset.i)];
    const g = (f) => el.querySelector(`[data-f="${f}"]`);
    l.name = g('name').value;
    if (g('no')) l.no = Number(g('no').value);
    l.item = g('item').checked; l.box = g('box').checked;
    if (g('hasSign').checked) {
      l.sign = l.sign || { question: '', options: [], answer: '' };
      if (g('q')) { l.sign.question = g('q').value; l.sign.options = g('opts').value.split(',').map(s => s.trim()).filter(Boolean); l.sign.answer = g('ans').value.trim(); }
    } else l.sign = null;
  });
}

const LOG_FMT = {
  swap: (l) => `🔄 ${l.by} 미션 바꾸기 (${l.from} → ${l.to})`,
  assign: (l) => `역할 배정 (마피아: ${l.mafia.join(', ')})`, start: () => '게임 시작',
  kill: (l) => `🔪 ${l.by} → ${l.target} 암살`, report: (l) => `🚨 ${l.by}이(가) ${l.body} 신고${l.where ? ' @' + l.where : ''} (공개: ${l.revealed.join(', ') || '없음'})`,
  emergency: (l) => `📢 ${l.by} 긴급회의 (공개: ${l.revealed.join(', ') || '없음'})`, hostMeeting: (l) => `📢 진행자 회의 소집 (공개: ${l.revealed.join(', ') || '없음'})`,
  task: (l) => `✅ ${l.by}(${ROLE_NAME[l.role]}${l.status !== 'alive' ? '·유령' : ''}) 임무 완료`,
  vote: (l) => `🗳 ${l.by} → ${l.target}`, voteResult: (l) => `투표 결과: ${l.why}`,
  resume: () => '▶ 활동 재개', pause: () => '⏸ 일시 정지', unpause: () => '▶ 일시 정지 해제',
  fix: (l) => `🛠 진행자 수정: ${l.target} ${l.action}`, end: (l) => `🏁 종료: ${l.reason}`,
};
function tabLog(v) {
  const t = (ms) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `<p class="small muted">진행자만 볼 수 있는 기록입니다. 참가자에게 보여 주지 마세요.</p>
    <div class="card log">${v.log.slice().reverse().map(l => `<div><span class="muted">${t(l.t)}</span> ${esc((LOG_FMT[l.type] || (() => l.type))(l))}</div>`).join('') || '기록 없음'}</div>`;
}

// ───────────── 이벤트 ─────────────
// ───────────── 초대 공유 (입장 링크 + 규칙 카드뉴스) ─────────────
const GUIDE_N = 12;
let guideFiles = null, guideLoading = null;
function loadGuideFiles() {
  if (guideFiles || guideLoading || !navigator.canShare) return guideLoading;
  guideLoading = Promise.all(Array.from({ length: GUIDE_N }, async (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    const b = await (await fetch(`/guide/${n}.jpg`)).blob();
    return new File([b], `야외마피아_규칙_${n}.jpg`, { type: 'image/jpeg' });
  })).then(f => { guideFiles = f; }).catch(() => { guideFiles = []; }).finally(() => { guideLoading = null; });
  return guideLoading;
}
function inviteText(code) {
  return `🕵️ 야외 마피아에 초대합니다!\n방 코드: ${code}\n\n① 입장하기\n${location.origin}/?room=${code}\n\n② 규칙 카드뉴스 (먼저 읽어 주세요)\n${location.origin}/guide?room=${code}`;
}
async function shareInvite(kind, code) {
  try {
    if (kind === 'shareCards') {
      // 카드뉴스 이미지 12장을 그대로 보냅니다(휴대폰 공유창 → 카카오톡). 안 되는 기기면 카드뉴스 링크를 공유합니다.
      if (navigator.canShare) {
        // 아이폰 사파리는 버튼을 누른 그 순간에만 공유창을 열어 줍니다. 그래서 미리 받아 둔 파일로 바로 엽니다.
        const ready = guideFiles;
        if (!ready) {
          toast('카드뉴스를 준비하는 중… 잠시 후 한 번 더 눌러 주세요.', '', 2500);
          await loadGuideFiles();
          return;
        }
        if (ready.length && navigator.canShare({ files: ready })) { await navigator.share({ files: ready }); return; }
      }
      const url = `${location.origin}/guide?room=${code}`;
      if (navigator.share) { await navigator.share({ title: '야외 마피아 규칙 카드뉴스', url }); return; }
      await navigator.clipboard.writeText(url); toast('이 기기는 이미지 공유가 안 돼서 카드뉴스 링크를 복사했습니다.', 'good', 3500);
      return;
    }
    const text = inviteText(code);
    if (navigator.share) { await navigator.share({ title: '야외 마피아 초대', text }); return; }
    await navigator.clipboard.writeText(text); toast('초대 문구를 복사했습니다. 카톡에 붙여 넣으세요.', 'good', 3500);
  } catch (err) {
    if (err && err.name === 'AbortError') return; // 공유창을 닫은 경우
    prompt('복사하세요', inviteText(code));
  }
}

app.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) {
    // 저장하지 않은 장소·임무 변경이 있으면 탭을 옮기기 전에 저장할지 묻습니다(그냥 옮기면 지운·고친 내용이 사라짐).
    if (tab.dataset.tab !== H.tab && H.view) {
      const dirtyP = placesDirty(H.view), dirtyM = !dirtyP && missionsDirty(H.view);
      if (dirtyP || dirtyM) {
        const what = dirtyP ? '장소' : '임무';
        if (!(await confirmBox(`${what} 변경을 저장할까요?`, `저장하지 않은 ${what} 변경이 있습니다. 저장하지 않고 옮기면 지우거나 고친 내용이 사라집니다. 취소하면 이 탭에 남습니다.`, '저장하고 이동'))) return;
        const r = dirtyP ? await act('locations', { locations: H.locDraft }) : await act('missions', { missions: H.misDraft });
        if (!r) return;
        toast(`${what}을(를) 저장했습니다.`, 'good');
      }
    }
    H.tab = tab.dataset.tab; if (H.tab === 'places') H.locDraft = null; if (H.tab === 'missions') H.misDraft = null; return render();
  }

  const run = e.target.closest('[data-run]');
  if (run && !run.disabled) {
    const a = run.dataset.run, v = H.view;
    if (a === 'shareJoin' || a === 'shareCards') return shareInvite(a, v.code);
    if (a === 'copyJoin' || a === 'copyHost' || a === 'copyScreen') {
      const text = a === 'copyJoin' ? inviteText(v.code)
        : a === 'copyScreen' ? `${location.origin}/screen?code=${v.code}&key=${encodeURIComponent(H.token)}`
        : `${location.origin}/host?code=${v.code}&key=${encodeURIComponent(H.token)}`;
      try { await navigator.clipboard.writeText(text); toast('복사했습니다.', 'good'); } catch (_) { prompt('복사하세요', text); }
      return;
    }
    if (a === 'newRoom') {
      if (!(await confirmBox('새 방을 만들까요?', '현재 방은 서버에 남지만, 이 기기에서는 진행자 링크로만 다시 열 수 있습니다. 먼저 진행자 링크를 복사해 두세요.', '새 방으로'))) return;
      if (H.stream) H.stream.close();
      store.del('mafia:hostlast'); H.view = null; H.tab = 'run';
      return renderStart();
    }
    if (a === 'start') {
      const notAck = v.players.filter(p => !p.ack);
      if (notAck.length && !(await confirmBox('아직 확인하지 않은 사람이 있습니다', `${notAck.map(p => esc(p.name)).join(', ')}<br>그래도 시작할까요?`, '그래도 시작'))) return;
      return act('start', { force: notAck.length > 0 }, '게임을 시작했습니다.');
    }
    if (a === 'assign' && v.phase === 'briefing' && !(await confirmBox('역할을 다시 배정할까요?', '모든 역할과 임무가 새로 정해집니다.', '다시 배정'))) return;
    if (a === 'end' && !(await confirmBox('게임을 종료할까요?', '팀 승리 없이 "진행자 종료"로 기록되고 전체 역할이 공개됩니다.', '게임 종료', true))) return;
    if (a === 'newGame' && v.phase !== 'ended' && !(await confirmBox('게임을 초기화할까요?', '진행 중인 판은 기록으로 보관되고, 같은 참가자로 대기 화면으로 돌아갑니다.', '초기화', true))) return;
    if (a === 'meeting' && !(await confirmBox('회의를 강제로 소집할까요?', '지금까지의 사망자가 모두 공개됩니다.', '소집'))) return;
    if (a === 'closeVote' && !(await confirmBox('투표를 지금 마감할까요?', '투표하지 않은 사람은 미투표로 처리됩니다.', '마감'))) return;
    if (a === 'extend') return act('extend', { sec: 60 }, '1분 연장했습니다.');
    if (a === 'exportSetup') return exportSetup(v);
    if (a === 'importSetup') return $('#setupFile').click();
    return act(a);
  }

  const pact = e.target.closest('[data-pact]');
  if (pact && pact.dataset.pact === 'setTag') {
    const t = prompt(`${pact.dataset.name} 님의 이름표 번호 (1~60, 0이면 해제)`, pact.dataset.tag);
    if (t === null || t.trim() === '') return;
    return act('setTag', { pid: pact.dataset.id, tag: Number(t) }, '이름표 번호를 바꿨습니다.');
  }
  if (pact) {
    const a = pact.dataset.pact, label = { kick: '내보내기', revive: '생존으로 복구', setDead: '사망 처리', completeTask: '현재 임무 완료 처리' }[a];
    if (!(await confirmBox(`${pact.dataset.name}: ${label}`, a === 'kick' ? '' : '수정 이력이 기록됩니다.', label, a !== 'revive'))) return;
    return act(a, { pid: pact.dataset.id }, '처리했습니다.');
  }

  const mis = e.target.closest('[data-mis]');
  if (mis) {
    syncMisDraft();
    const a = mis.dataset.mis;
    if (a === 'add') { H.misDraft.push({ type: 'game', game: 'random', loc: '', title: '', desc: '' }); return renderKeepMis(); }
    if (a === 'del') { H.misDraft.splice(Number(mis.dataset.i), 1); return renderKeepMis(); }
    if (a === 'fill') {
      const ls = H.view.locations, names = ls.map(l => esc(l.name)).join(', ');
      if (!(await confirmBox(`장소 ${ls.length}곳에 미니게임을 채울까요?`, `저장된 장소마다 미니게임(무작위) 임무가 하나씩 ${H.misDraft.length ? '지금 목록 뒤에 ' : ''}추가됩니다.<br><b>${names}</b><br>안 쓰는 장소가 있으면 장소 탭에서 지우고 저장한 뒤 채우세요.`, '채우기'))) return;
      H.misDraft = H.misDraft.concat(defaultMissions(H.view)); return renderKeepMis();
    }
    if (a === 'clear') {
      if (!(await confirmBox('임무 목록을 비울까요?', '저장하면 장소 정보로 자동 배정하는 방식으로 돌아갑니다.', '비우기', true))) return;
      H.misDraft = []; return renderKeepMis();
    }
    if (a === 'save') {
      const r = await act('missions', { missions: H.misDraft });
      if (r) { H.misDraft = null; toast('임무를 저장했습니다.', 'good'); render(); }
      return;
    }
  }

  const pdel = e.target.closest('[data-photo-del]');
  if (pdel) {
    if (H.locDraft) syncLocDraft();
    if (await confirmBox('장소 사진을 지울까요?', '참가자 임무 카드에서도 사라집니다.', '지우기', true)) await sendLocPhoto(pdel.dataset.photoDel, null);
    return;
  }
  const loc = e.target.closest('[data-loc]');
  if (loc) {
    syncLocDraft();
    if (loc.dataset.loc === 'add') { if (H.locDraft.length < 10) H.locDraft.push({ name: '', no: nextFreeNo(), item: false, box: false, sign: null }); return renderKeepDraft(); }
    if (loc.dataset.loc === 'del') { if (H.locDraft.length > 1) H.locDraft.splice(Number(loc.dataset.i), 1); return renderKeepDraft(); }
    if (loc.dataset.loc === 'save') {
      const r = await act('locations', { locations: H.locDraft });
      if (r) { H.locDraft = null; toast('장소를 저장했습니다. QR은 01~10번 고정이라 다시 뽑지 않아도 됩니다.', 'good'); render(); }
    }
  }
});
// 설정 파일: 임무의 장소는 장소 번호로 저장해 다른 방에서도 맞게 연결합니다.
function exportSetup(v) {
  const noOf = (id) => (v.locations.find(l => l.id === id) || {}).no;
  const setup = {
    app: 'outdoor-mafia', version: 1, savedAt: new Date().toISOString(),
    settings: v.settings,
    locations: v.locations.map(l => ({ no: l.no, name: l.name, sign: l.sign, item: l.item, box: l.box })),
    missions: v.missions.map(m => ({ type: m.type, game: m.game, title: m.title, desc: m.desc, q: m.q, locNo: noOf(m.loc), loc2No: m.loc2 ? noOf(m.loc2) : undefined })),
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(setup, null, 2)], { type: 'application/json' }));
  a.download = `야외마피아-설정-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('설정 파일을 저장했습니다.', 'good');
}
app.addEventListener('change', async (e) => {
  // 장소 QR 번호를 바꾸면 다른 장소의 '(사용 중)' 표시를 바로 고칩니다.
  if (e.target.matches && e.target.matches('select[data-f="no"]') && H.locDraft) {
    syncLocDraft(); renderKeepDraft();
    const again = document.querySelector(`.locedit[data-i="${e.target.closest('.locedit').dataset.i}"] select[data-f="no"]`);
    if (again) again.focus();
    return;
  }
  if (e.target.id === 'setupFile') {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    let setup;
    try { setup = JSON.parse(await file.text()); } catch (_) { return toast('설정 파일을 읽지 못했습니다.', 'bad'); }
    if (!(await confirmBox('설정을 불러올까요?', '지금 방의 설정·장소·임무가 파일 내용으로 바뀝니다. 참가자와 이름표는 그대로입니다.', '불러오기'))) return;
    const r = await act('importSetup', { setup });
    if (r) { H.locDraft = null; H.misDraft = null; toast(`불러왔습니다 (장소 ${r.result.locations}곳, 임무 ${r.result.missions}개)`, 'good'); render(); }
    return;
  }
  if (e.target.matches('[data-m="type"]')) { syncMisDraft(); return renderKeepMis(); }
  if (e.target.matches('[data-f="hasSign"]')) { syncLocDraft(); renderKeepDraft(); }
});
function renderKeepDraft() {
  const d = H.locDraft; render(); H.locDraft = d; // tabPlaces는 대기 단계에서 초안을 유지
}
app.addEventListener('submit', async (e) => {
  if (e.target.id !== 'setForm') return;
  e.preventDefault();
  const f = new FormData(e.target), settings = {};
  SETTING_FIELDS.forEach(([k]) => { settings[k] = Number(f.get(k)); });
  settings.gatherPlace = f.get('gatherPlace');
  settings.revealEjectedRole = f.get('revealEjectedRole') === 'on';
  settings.keepAwake = f.get('keepAwake') === 'on';
  settings.killByScan = f.get('killByScan') === 'on';
  act('settings', { settings }, '설정을 저장했습니다.');
});

if (H.code && H.token) connect();
else renderStart();
