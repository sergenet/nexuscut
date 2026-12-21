const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { OpenAI } = require('openai');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dotenv = require('dotenv');
const { exec } = require('child_process');
const util = require('util');

dotenv.config();
const execPromise = util.promisify(exec);

const app = express();
app.use(cors());
app.use(express.json());

// No file size limit on multer - stores to temp dir
const upload = multer({ dest: os.tmpdir() });

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const JAPANESE_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const HAS_PUNCTUATION_RE = /[、。！？!?]$/;
const SENTENCE_FINAL_RE = /(?:です|ます|でした|ました|ません|ませんでした|ましょう|でしょう|ですか|ますか|でしたか|ましたか|ませんか|ましょうか|ですよ|ますよ|ですよね|ますよね|ですね|ますね|でしたね|ましたね|ましょうね|でしょうね|ください|なさい|くださいね|くださいよ|くださいませ|なさいよ|なさいね|んだ|んだよ|んだね|んだよね|のだ|のだよ|のだね|のだよね|のだった|だった|だったよ|だったね|だったよね|じゃない|じゃないか|ではない|ではないか|かもしれない|かもしれません|に違いない|に違いありません|はずだ|はずだった|べきだ|べきだった|わけだ|わけだった|ことだ|ものだ|つもりだ|つもりだった|かな|かしら)$/;
const AUXILIARY_RE = /^(?:ます|です|でした|ました|ません|ませんでした|ましょう|でしょう|だ|だった|た|て|で|ない|なかった|たい|たかった|いる|います|いた|いました|くる|きます|きた|きました|いく|いきます|いった|いきました|しまう|しまいます|しまった|しまいました|みる|みます|おく|おきます|もらう|くれる|あげる)$/;
const CLAUSE_CONTINUATION_RE = /^(?:が|けど|けれど|けれども|から|ので|のに|し|て|で|と|ば|なら|ならば|たり|ながら|つつ|ても|たら|れば|ものの|くせに|くせして|にもかかわらず|にも関わらず|としても|にしても|にせよ|にしろ|かどうか|と|って|か|ね|よ|な|よね|さ|ぞ|ぜ|わ)$/;
const CLAUSE_ENDING_RE = /^(?:けど|けれど|けれども|ので|のに|ても|たら|れば|なら|ならば|ものの|くせに|くせして|つつ|から|し|ながら|ば|にもかかわらず|にも関わらず|だからといって|としても|にしても|にせよ|にしろ|ものなら|かどうか|ですが|ますが|でしたが|ましたが|ですけど|ますけど|でしたけど|ましたけど|んだけど|んですけど|んですが)$/;
const SENTENCE_STARTER_RE = /^(?:でも|しかし|だから|では|じゃあ|じゃ|まあ|まず|そして|それで|ところで|また|なお|ただし|つまり|一方|一方で|それに|それでは|というのも|なぜなら|ただ|もっとも|ちなみに|さらに|次に|要するに|言い換えれば|例えば|たとえば|実際に|確かに|もちろん|やはり|結局|とはいえ|だとすれば|それから|それなら|だったら|だとすると|その上|そのうえ|しかも|おまけに|逆に|反対に|とにかく|いずれにしても|要は|ようするに|具体的には|実際は|あるいは|または|もしくは|ところが|だが|ですから|けれど|けれども|あのね|ええと|えっと|その代わり|そのかわり|そのくせ|その上で|そのうえで)$/;

// Whisper sometimes returns Japanese word tokens with sentence punctuation
// missing or detached. Restore 。 after clear sentence endings and 、 after
// sentence-initial conjunctions so caption grouping breaks on sentences.
function restoreJapanesePunctuation(transcription) {
  const words = transcription && transcription.words;
  if (!Array.isArray(words) || words.length === 0) return transcription;
  const tokens = words.map((word) => String((word && word.word) || '').trim());
  const isJapanese = transcription.language === 'ja'
    || JAPANESE_RE.test(`${transcription.text || ''}${tokens.join('')}`);
  if (!isJapanese) return transcription;

  const outputs = [...tokens];
  for (let index = 0; index < outputs.length; index++) {
    let token = outputs[index];
    if (!token) continue;

    if (!HAS_PUNCTUATION_RE.test(token) && SENTENCE_FINAL_RE.test(token)) {
      const next = tokens[index + 1] || '';
      const nextBare = next.replace(/[、。！？!?]/g, '');
      const followedByPunctuation = /^[、。！？!?]/.test(next);
      const continuesClause = CLAUSE_CONTINUATION_RE.test(nextBare);
      if (!followedByPunctuation && !continuesClause) token += '。';
    }

    if (!HAS_PUNCTUATION_RE.test(token) && SENTENCE_STARTER_RE.test(token)) {
      const previous = index > 0 ? outputs[index - 1] : '';
      if (index === 0 || /[。！？!?]$/.test(previous)) token += '、';
    }

    if (!HAS_PUNCTUATION_RE.test(token) && CLAUSE_ENDING_RE.test(token) && index > 0) {
      const previous = outputs[index - 1];
      const next = tokens[index + 1] || '';
      const nextBare = next.replace(/[、。！？!?]/g, '');
      const previousEndedSentence = /[。！？!?]$/.test(previous);
      const nextIsPunctuation = /^[、。！？!?]/.test(next);
      const nextIsAuxiliary = AUXILIARY_RE.test(nextBare);
      if (!previousEndedSentence && !nextIsPunctuation && !nextIsAuxiliary) token += '、';
    }

    outputs[index] = token;
  }

  words.forEach((word, index) => {
    word.word = outputs[index];
  });
  transcription.text = outputs.join('');
  return transcription;
}

// Full video transcription with ffmpeg audio extraction - NO size limits here!
app.post('/api/transcribe', upload.single('file'), async (req, res) => {
  const tempVideoPath = req.file ? req.file.path : null;
  const tempAudioPath = tempVideoPath ? tempVideoPath + '_audio.mp3' : null;
  try {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });

    console.log('Received file:', req.file.originalname, 'size:', req.file.size, 'bytes');

    // Find ffmpeg from @ffmpeg-installer or system
    let ffmpegCmd;
    try { ffmpegCmd = require('@ffmpeg-installer/ffmpeg').path; } catch(e) { ffmpegCmd = 'ffmpeg'; }

    // Whisper does not need a music-quality stereo track.  A compact mono speech
    // track is more reliable for long recordings and stays below its upload limit.
    const command = `"${ffmpegCmd}" -y -fflags +genpts+igndts -i "${tempVideoPath}" -vn -af "loudnorm=I=-16:TP=-1.5:LRA=11" -ac 1 -ar 16000 -acodec libmp3lame -b:a 48k "${tempAudioPath}"`;
    console.log('Extracting audio with ffmpeg...');
    await execPromise(command);

    const stat = fs.statSync(tempAudioPath);
    if (stat.size === 0) throw new Error('Extracted audio is empty.');

    console.log('Sending to Whisper API...');
    const transcription = restoreJapanesePunctuation(await openai.audio.transcriptions.create({
      file: fs.createReadStream(tempAudioPath),
      model: 'whisper-1',
      response_format: 'verbose_json',
      timestamp_granularities: ['word'],
    }));

    res.json({ transcription });
  } catch (error) {
    console.error('Transcription error:', error.message);
    const details = error && error.message ? error.message : '';
    // FFmpeg emits this when the uploaded video contains only a video stream.
    // Surface a useful, actionable answer instead of its internal command output.
    if (/does not contain any stream|Stream map .*matches no streams|Output file .*does not contain any stream/i.test(details)) {
      return res.status(422).json({
        error: 'This video has no audio track, so Auto Captions cannot detect speech. Use a video with spoken audio, or add captions manually.'
      });
    }
    res.status(500).json({ error: 'Caption generation could not be completed. Please try again, or use a shorter video with clear spoken audio.' });
  } finally {
    try { if (tempVideoPath && fs.existsSync(tempVideoPath)) fs.unlinkSync(tempVideoPath); } catch(e) {}
    try { if (tempAudioPath && fs.existsSync(tempAudioPath)) fs.unlinkSync(tempAudioPath); } catch(e) {}
  }
});

// Image Background Removal
app.post('/api/remove-bg', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No image file provided' });
    const inputPath = path.join(__dirname, req.file.path);
    const renamedInput = inputPath + '.jpg';
    fs.renameSync(inputPath, renamedInput);
    const outputPath = inputPath + '_no_bg.png';
    exec(`rembg i ${renamedInput} ${outputPath}`, (error, stdout, stderr) => {
      if (error) {
        console.error('rembg error:', stderr);
        if (fs.existsSync(renamedInput)) fs.unlinkSync(renamedInput);
        return res.status(500).json({ error: 'Background removal failed' });
      }
      res.sendFile(outputPath, () => {
        if (fs.existsSync(renamedInput)) fs.unlinkSync(renamedInput);
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      });
    });
  } catch (error) {
    res.status(500).json({ error: 'Background removal failed' });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`NexusCut AI Backend running on port ${PORT}`));
