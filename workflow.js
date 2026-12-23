const fs = require('node:fs');
const path = require('node:path');

const readPrompt = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const text = { type: 'string' };
const array = items => ({ type: 'array', items });
const object = properties => ({
  type: 'object',
  required: Object.keys(properties),
  additionalProperties: false,
  properties
});

const designStep = {
  name: 'case_design',
  prompt: readPrompt('prompts/design.md'),
  schema: object({
    playerPreferences: text,
    incident: text,
    truth: text,
    rooms: array(object({ role: text, puzzle: text, answer: text }))
  })
};
const generationStep = {
  name: 'escape_game',
  prompt: readPrompt('prompt.md'),
  schema: object({
    title: text,
    introduction: text,
    ending: text,
    rooms: array(object({
      title: text,
      scene: text,
      items: array(object({ name: text, clue: text })),
      question: text,
      hint: text,
      explanation: text
    }))
  })
};
const evaluationStep = {
  name: 'puzzle_evaluation',
  prompt: readPrompt('prompts/evaluate.md'),
  schema: object({
    rooms: array(object({
      roomNumber: { type: 'integer' },
      answer: text,
      evidence: array(text),
      reasoning: text,
      issues: array(text)
    }))
  })
};

const isText = (value, limit) => typeof value === 'string' && !!value.trim() && value.length <= limit;
const normalizeAnswer = value => value.normalize('NFKC').trim().toUpperCase();
const hasLength = (value, length) => Array.isArray(value) && value.length === length;

async function requestCompletion(step, input, tokenLimit, signal) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.OPENAI_API_KEY
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      store: false,
      messages: [
        { role: 'system', content: step.prompt },
        { role: 'user', content: JSON.stringify(input) }
      ],
      max_completion_tokens: tokenLimit,
      response_format: {
        type: 'json_schema',
        json_schema: { name: step.name, strict: true, schema: step.schema }
      }
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(65_000)])
  });
  if (!response.ok) {
    throw new Error(step.name + ' OpenAI HTTP ' + response.status, {
      cause: { status: response.status }
    });
  }
  return response.json();
}

async function callOpenAI(step, input, signal, onStage) {
  let tokenLimit = 3500;
  let completion = await requestCompletion(step, input, tokenLimit, signal);
  let choice = completion.choices?.[0];
  if (choice?.finish_reason === 'length' && !choice.message?.refusal) {
    console.warn(`${step.name} reached its output limit (${tokenLimit} tokens); retrying once`);
    onStage('retry_response');
    tokenLimit = 12000;
    completion = await requestCompletion(step, input, tokenLimit, signal);
    choice = completion.choices?.[0];
  }

  const finishReason = choice?.finish_reason ?? 'missing';
  const refused = Boolean(choice?.message?.refusal);
  if (finishReason !== 'stop' || refused || !choice.message?.content?.trim()) {
    throw new Error(`${step.name} returned no usable response (finish_reason=${finishReason}, refusal=${refused}, limit=${tokenLimit})`, {
      cause: { finishReason, refused }
    });
  }
  try {
    return JSON.parse(choice.message.content);
  } catch {
    throw new Error(`${step.name} returned invalid JSON`);
  }
}

function validDesign(design) {
  return design && isText(design.playerPreferences, 300) && isText(design.incident, 300) &&
    isText(design.truth, 300) && hasLength(design.rooms, 3) &&
    design.rooms.every(room => room && isText(room.role, 200) && isText(room.puzzle, 300) &&
      typeof room.answer === 'string' && /^[A-Za-z0-9]{2,8}$/.test(room.answer));
}

function validDraft(game) {
  return game && isText(game.title, 36) && isText(game.introduction, 240) &&
    isText(game.ending, 240) && hasLength(game.rooms, 3) && game.rooms.every(room =>
      room && isText(room.title, 26) && isText(room.scene, 160) &&
      isText(room.question, 100) && isText(room.hint, 120) && isText(room.explanation, 180) &&
      hasLength(room.items, 2) &&
      room.items.every(item => item && isText(item.name, 26) && isText(item.clue, 160)) &&
      room.items[0].name.trim() !== room.items[1].name.trim());
}

function playerView(game) {
  return {
    title: game.title,
    introduction: game.introduction,
    rooms: game.rooms.map(({ title, scene, question, items }, index) => ({
      roomNumber: index + 1, title, scene, question, items
    }))
  };
}

function reviewPuzzles(design, draft, review) {
  if (!hasLength(review?.rooms, 3)) {
    return { issues: ['評価で3部屋の解答が揃いませんでした。'] };
  }
  const issues = [];
  const rooms = draft.rooms.map((room, index) => {
    const roomNumber = index + 1;
    const expectedAnswer = design.rooms[index].answer;
    const reports = review.rooms.filter(report => report?.roomNumber === roomNumber);
    if (reports.length !== 1) {
      issues.push(`部屋${roomNumber}の評価が見つかりませんでした。`);
      return;
    }
    const { answer, evidence, reasoning, issues: reportedIssues } = reports[0];
    if (!Array.isArray(reportedIssues)) {
      issues.push(`部屋${roomNumber}の評価形式が不正です。`);
      return;
    }
    for (const problem of reportedIssues) {
      issues.push(`部屋${roomNumber}の指摘: ${String(problem).slice(0, 300)}`);
    }
    if (!isText(answer, 16) || normalizeAnswer(answer) !== normalizeAnswer(expectedAnswer)) {
      issues.push(`部屋${roomNumber}でプレイヤー情報から得た答えが設計上の正解と一致しません。`);
    }
    if (!isText(reasoning, 300) || !hasLength(evidence, 2) ||
        !evidence.every((quote, item) => isText(quote, 160) && room.items[item].clue.includes(quote.trim()))) {
      issues.push(`部屋${roomNumber}で両方の手掛かりに基づく根拠が確認できません。`);
    }
    return { roomNumber, answer, expectedAnswer, evidence, reasoning };
  });
  return { issues, rooms };
}

async function generateGame(input, onStage, signal) {
  onStage('design');
  const design = await callOpenAI(designStep, input, signal, onStage);
  if (!validDesign(design)) return null;

  let revision;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    onStage(attempt === 0 ? 'generate' : 'revise');
    const draft = await callOpenAI(generationStep, { input, design, revision }, signal, onStage);
    if (!validDraft(draft)) {
      revision = { issues: ['3部屋・各2つの手掛かりと、各項目の文字数上限を確認してください。'] };
      continue;
    }

    onStage('evaluate');
    const review = await callOpenAI(evaluationStep, playerView(draft), signal, onStage);
    const result = reviewPuzzles(design, draft, review);
    if (result.issues.length === 0) {
      return {
        title: 'ひらけ、密室。',
        data: [{
          ...draft,
          rooms: draft.rooms.map((room, index) => ({ ...room, answer: design.rooms[index].answer }))
        }],
        evaluation: result.rooms
      };
    }
    revision = { draft, issues: result.issues };
  }
  return null;
}

module.exports = { generateGame, isText };
