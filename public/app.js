const select = selector => document.querySelector(selector);
const form = select('#generate');
const sampleButton = select('#sample');
const formStatus = select('#form-status');
const setup = select('#setup');
const play = select('#play');
const activeRoom = select('#active-room');
const end = select('#end');
const next = select('#next');
const answerForm = select('#answer-form');
const answerFields = select('#answer-fields');
const answer = select('#answer');
const normalizeAnswer = value => value.normalize('NFKC').trim().toUpperCase();
const progressMessages = {
  design: '入力条件を分析し、事件を設計しています…',
  generate: '3つの部屋と手掛かりを作っています…',
  evaluate: 'AIが手掛かりを読み、謎が解けるか確かめています…',
  retry_response: 'AIの応答が途中で切れたため、もう一度待っています…',
  revise: '評価の指摘をもとに、謎を作り直しています…'
};
let payload;
let roomIndex = 0;
let sample = false;

function button(label, cssClass) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = cssClass;
  element.textContent = label;
  return element;
}

function drawProgress(escaped = false) {
  const game = payload.data[0];
  select('#room-nav').replaceChildren(...game.rooms.map((room, index) => {
    const item = document.createElement('li');
    const cleared = escaped || index < roomIndex;
    const current = index === roomIndex && !escaped;
    item.textContent = cleared ? '✓ ' + room.title : '部屋 ' + (index + 1);
    item.className = cleared ? 'cleared' : current ? 'current' : '';
    if (current) item.setAttribute('aria-current', 'step');
    return item;
  }));
}

function drawRoom() {
  const room = payload.data[0].rooms[roomIndex];
  const investigated = new Set();
  let solved = false;
  const answerStatus = select('#answer-status');
  const hint = select('#hint');
  const hintButton = select('#hint-button');
  const lastRoom = roomIndex === payload.data[0].rooms.length - 1;

  drawProgress();
  select('#room-title').textContent = room.title;
  select('#scene').textContent = room.scene;
  select('#question').textContent = room.question;
  select('#instruction').hidden = false;
  answerStatus.textContent = '';
  answerStatus.classList.remove('solved');
  answerForm.reset();
  answerFields.disabled = true;
  hint.hidden = true;
  hint.textContent = room.hint;
  hintButton.textContent = 'ヒントを見る';
  hintButton.setAttribute('aria-expanded', 'false');
  hintButton.setAttribute('aria-controls', 'hint');
  hintButton.onclick = () => {
    hint.hidden = !hint.hidden;
    hintButton.textContent = hint.hidden ? 'ヒントを見る' : 'ヒントを閉じる';
    hintButton.setAttribute('aria-expanded', String(!hint.hidden));
  };
  next.hidden = true;
  next.textContent = lastRoom ? '外へ出る' : '次の部屋へ';

  answerForm.onsubmit = event => {
    event.preventDefault();
    if (solved || investigated.size !== room.items.length) return;
    if (normalizeAnswer(answer.value) !== normalizeAnswer(room.answer)) {
      answerStatus.textContent = '鍵は開かなかった。手掛かりをもう一度見てみよう。';
      answer.focus();
      answer.select();
      return;
    }
    solved = true;
    answerFields.disabled = true;
    answerStatus.textContent = '鍵が開いた！ ' + room.explanation;
    answerStatus.classList.add('solved');
    next.hidden = false;
    next.focus();
  };

  const itemCards = room.items.map((item, index) => {
    const card = document.createElement('article');
    const inspect = button('調べる · ' + item.name, 'investigate');
    const clue = document.createElement('p');
    clue.id = 'clue-' + index;
    clue.hidden = true;
    clue.textContent = item.clue;
    inspect.setAttribute('aria-controls', clue.id);
    inspect.setAttribute('aria-expanded', 'false');
    inspect.onclick = () => {
      clue.hidden = !clue.hidden;
      inspect.setAttribute('aria-expanded', String(!clue.hidden));
      if (!clue.hidden) investigated.add(index);
      if (!solved && investigated.size === room.items.length) {
        answerFields.disabled = false;
        select('#instruction').hidden = true;
      }
    };
    card.append(inspect, clue);
    return card;
  });
  select('#items').replaceChildren(...itemCards);
  select('#room-title').focus();
}

function startGame(data, isSample) {
  payload = data;
  sample = isSample;
  roomIndex = 0;
  setup.hidden = true;
  play.hidden = false;
  end.hidden = true;
  activeRoom.hidden = false;
  select('#source').textContent = sample ? 'サンプル' : 'AI生成';
  select('#game-title').textContent = payload.data[0].title;
  select('#prologue').textContent = payload.data[0].introduction;
  drawRoom();
  select('#game-title').focus();
}

next.onclick = () => {
  if (next.hidden) return;
  if (roomIndex < payload.data[0].rooms.length - 1) {
    roomIndex += 1;
    drawRoom();
    return;
  }
  drawProgress(true);
  activeRoom.hidden = true;
  end.hidden = false;
  select('#ending').textContent = payload.data[0].ending;
  const evaluation = select('#evaluation-details');
  evaluation.hidden = !payload.evaluation;
  evaluation.open = false;
  select('#evaluation').replaceChildren(...(payload.evaluation ?? []).map(report => {
    const item = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = payload.data[0].rooms[report.roomNumber - 1].title;
    const comparison = document.createElement('p');
    comparison.textContent = `AIの答え ${report.answer} ／ 設計上の正解 ${report.expectedAnswer}`;
    const reasoning = document.createElement('p');
    reasoning.textContent = report.reasoning;
    const evidence = document.createElement('p');
    evidence.textContent = report.evidence.map(quote => `「${quote}」`).join(' ／ ');
    item.append(heading, comparison, reasoning, evidence);
    return item;
  }));
  select('#json-details').open = false;
  select('#json-label').textContent = sample ? 'サンプルのJSONを見る' : 'APIレスポンスのJSONを見る';
  select('#json').textContent = JSON.stringify(payload, null, 2);
  select('#end-title').focus();
};

select('#replay').onclick = () => startGame(payload, sample);
select('#back').onclick = () => {
  play.hidden = true;
  setup.hidden = false;
  sampleButton.focus();
};
select('.brand').onclick = () => { if (!play.hidden) select('#back').click(); };
select('.text-link').onclick = () => { select('#about').open = true; };
sampleButton.onclick = () => {
  if (location.protocol !== 'file:') formStatus.textContent = '';
  startGame(sampleGame, true);
};

if (location.protocol === 'file:') {
  select('#fields').disabled = true;
  formStatus.textContent = 'このプレビューではサンプルで遊べます。AI生成にはサーバーの起動が必要です。';
}

async function readGeneration(response) {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    return response.json();
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  let result;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const message = JSON.parse(line);
        if (message.stage) {
          formStatus.textContent = progressMessages[message.stage] ?? formStatus.textContent;
        } else {
          result = message;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (pending || !result) throw new Error('Incomplete game response');
  return result;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (select('#fields').disabled) return;
  const input = Object.fromEntries(new FormData(form));
  input.setting = input.setting.trim();
  if (!input.setting) {
    formStatus.textContent = '舞台を入力してください。';
    form.elements.setting.focus();
    return;
  }
  formStatus.textContent = '生成を準備しています…';
  select('#fields').disabled = true;
  sampleButton.disabled = true;
  try {
    const response = await fetch('/api/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(240_000)
    });
    const data = await readGeneration(response);
    if (!response.ok || data.error) {
      formStatus.textContent = data.error || 'ゲームを作れませんでした。';
      return;
    }
    if (!Array.isArray(data.data?.[0]?.rooms) || data.data[0].rooms.length !== 3) {
      throw new Error('Unexpected game data');
    }
    formStatus.textContent = '';
    startGame(data, false);
  } catch {
    formStatus.textContent = 'ゲームを受け取れませんでした。通信状況を確認して再度お試しください。';
  } finally {
    select('#fields').disabled = false;
    sampleButton.disabled = false;
  }
});
