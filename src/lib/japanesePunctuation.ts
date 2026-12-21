type PunctuationWord = { word?: string | null };
type PunctuationTranscription = {
  text?: string | null;
  language?: string | null;
  words?: PunctuationWord[] | null;
};

const JAPANESE_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const HAS_PUNCTUATION_RE = /[、。！？!?]$/;
const SENTENCE_FINAL_RE = /(?:です|ます|でした|ました|ません|ませんでした|でしょう|ましょう|ください|なさい)$/;
const CLAUSE_CONTINUATION_RE = /^(?:が|けど|けれど|けれども|から|ので|のに|し|て|で|と|ば|なら|たり|ながら|つつ)$/;
const SENTENCE_STARTER_RE = /^(?:でも|しかし|だから|では|じゃあ|じゃ|まあ|まず|そして|それで|ところで|また|なお|ただし|つまり|一方)$/;

/**
 * Whisper sometimes returns Japanese word tokens with sentence punctuation
 * missing or detached (especially for short clips). Restore 。 after clear
 * sentence endings and 、 after sentence-initial conjunctions so caption
 * grouping can break on sentences instead of splitting subword tokens.
 * Existing punctuation is left untouched.
 */
export function restoreJapanesePunctuation<T extends PunctuationTranscription>(transcription: T): T {
  const words = transcription.words;
  if (!Array.isArray(words) || words.length === 0) return transcription;

  const tokens = words.map(word => String(word.word ?? '').trim());
  const isJapanese = transcription.language === 'ja'
    || JAPANESE_RE.test(`${transcription.text ?? ''}${tokens.join('')}`);
  if (!isJapanese) return transcription;

  const outputs = [...tokens];
  for (let index = 0; index < outputs.length; index++) {
    let token = outputs[index];
    if (!token) continue;

    if (!HAS_PUNCTUATION_RE.test(token) && SENTENCE_FINAL_RE.test(token)) {
      const next = tokens[index + 1] ?? '';
      const nextBare = next.replace(/[、。！？!?]/g, '');
      const followedByPunctuation = /^[、。！？!?]/.test(next);
      const continuesClause = CLAUSE_CONTINUATION_RE.test(nextBare);
      if (!followedByPunctuation && !continuesClause) token += '。';
    }

    if (!HAS_PUNCTUATION_RE.test(token) && SENTENCE_STARTER_RE.test(token)) {
      const previous = index > 0 ? outputs[index - 1] : '';
      if (index === 0 || /[。！？!?]$/.test(previous)) token += '、';
    }

    outputs[index] = token;
  }

  words.forEach((word, index) => {
    word.word = outputs[index];
  });
  transcription.text = outputs.join('');
  return transcription;
}
