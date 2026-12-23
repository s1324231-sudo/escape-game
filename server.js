/*
 * 授業用 generic-webapi の server.js から Express の初期化、/api/ の
 * 入出力、OpenAI 呼び出しと JSON.parse() を引用・改変。
 * Ko Fujimura, MIT (上流 README)
 * https://github.com/s1324231-sudo/generic-webapi/blob/c2cac0bc8fc0b79a539d47270c864b8637da8b38/server.js
 * 脱出ゲーム用のスキーマ、入力・出力の検証、利用制限を追加。
 */
const express = require('express');
const path = require('node:path');
const { generateGame, isText } = require('./workflow');
require('dotenv').config({ path: path.join(__dirname, '.env.local') });

const app = express();
const port = process.env.PORT || 8080;
const levels = ['やさしい', 'ふつう', 'むずかしい'];
const tones = ['ほのぼの', 'ミステリー', 'ちょいホラー'];

if (process.env.RENDER === 'true') app.set('trust proxy', 1);
app.use(express.json({ limit: '4kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const nextByAddress = new Map();
let windowEnd = 0;
let requests = 0;
function allowGeneration(address) {
  const now = Date.now();
  if (now >= windowEnd) {
    windowEnd = now + 60 * 60_000;
    requests = 0;
    nextByAddress.clear();
  }
  if (requests >= 100 || now < (nextByAddress.get(address) ?? 0)) return false;
  nextByAddress.set(address, now + 5000);
  requests += 1;
  return true;
}

app.post('/api/', async (req, res) => {
  const { setting, level, tone } = req.body || {};
  if (!isText(setting, 80) || !levels.includes(level) || !tones.includes(tone)) {
    return res.status(400).json({ error: '舞台・難易度・雰囲気を確認してください。' });
  }
  if (!process.env.OPENAI_API_KEY) {
    return res.status(503).json({ error: 'サーバーにOpenAI APIキーが設定されていません。サンプルは遊べます。' });
  }
  if (!allowGeneration(req.ip)) {
    return res.status(429).json({ error: '生成リクエストの上限に達しました。時間をおいてお試しください。' });
  }
  const stream = req.accepts(['application/json', 'application/x-ndjson']) === 'application/x-ndjson';
  const cancellation = new AbortController();
  res.once('close', () => cancellation.abort());

  if (stream) {
    res.type('application/x-ndjson');
    res.set('Cache-Control', 'no-store, no-transform');
    res.flushHeaders();
  }
  const sendStage = stage => {
    if (stream && !res.destroyed) res.write(JSON.stringify({ stage }) + '\n');
  };
  const finish = (status, payload) => {
    if (res.destroyed) return;
    if (stream) {
      res.end(JSON.stringify(payload) + '\n');
    } else {
      res.status(status).json(payload);
    }
  };
  try {
    const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(230_000)]);
    const result = await generateGame({ setting: setting.trim(), level, tone }, sendStage, signal);
    if (!result) {
      return finish(422, { error: '手掛かりで解ける謎に仕上げられませんでした。もう一度生成してください。' });
    }
    return finish(200, result);
  } catch (error) {
    if (cancellation.signal.aborted) return;
    console.error('Game generation failed:', error.message);
    if (error.cause?.status === 401) {
      return finish(502, { error: 'OpenAI APIの認証に失敗しました。サーバーのAPIキー設定を確認してください。サンプルは遊べます。' });
    }
    if (error.cause?.refused || error.cause?.finishReason === 'content_filter') {
      return finish(422, { error: 'この舞台設定ではAIが回答できませんでした。別の舞台でお試しください。' });
    }
    if (error.cause?.finishReason === 'length' || error.name === 'TimeoutError') {
      return finish(504, { error: 'AIが回答を完了できませんでした。舞台の説明を短くするか、時間をおいてお試しください。' });
    }
    return finish(502, { error: 'AIの応答を受け取れませんでした。時間をおいて再度お試しください。' });
  }
});

app.use((error, req, res, next) => {
  if (error.status === 400 || error.status === 413) {
    return res.status(error.status).json({ error: '入力データの形式またはサイズを確認してください。' });
  }
  next(error);
});

app.listen(port, '0.0.0.0', () => console.log('ひらけ、密室。 ポート ' + port));
