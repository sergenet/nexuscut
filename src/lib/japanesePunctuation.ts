type PunctuationWord = { word?: string | null };
type PunctuationTranscription = {
  text?: string | null;
  language?: string | null;
  words?: PunctuationWord[] | null;
};

const JAPANESE_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const HAS_PUNCTUATION_RE = /[、。！？!?]$/;
const SENTENCE_FINAL_RE = /(?:です|ます|でした|ました|ません|ませんでした|ましょう|でしょう|ですか|ますか|でしたか|ましたか|ませんか|ましょうか|ですよ|ますよ|ですよね|ますよね|ですね|ますね|でしたね|ましたね|ましょうね|でしょうね|ください|なさい|くださいね|くださいよ|くださいませ|なさいよ|なさいね|んだ|んだよ|んだね|んだよね|のだ|のだよ|のだね|のだよね|のだった|だった|だったよ|だったね|だったよね|じゃない|じゃないか|ではない|ではないか|かもしれない|かもしれません|に違いない|に違いありません|はずだ|はずだった|べきだ|べきだった|わけだ|わけだった|ことだ|ものだ|つもりだ|つもりだった|かな|かしら)$/;
const AUXILIARY_RE = /^(?:ます|です|でした|ました|ません|ませんでした|ましょう|でしょう|だ|だった|た|て|で|ない|なかった|たい|たかった|いる|います|いた|いました|くる|きます|きた|きました|いく|いきます|いった|いきました|しまう|しまいます|しまった|しまいました|みる|みます|おく|おきます|もらう|くれる|あげる)$/;
const CLAUSE_CONTINUATION_RE = /^(?:が|けど|けれど|けれども|から|ので|のに|し|て|で|と|ば|なら|ならば|たり|ながら|つつ|ても|たら|れば|ものの|くせに|くせして|にもかかわらず|にも関わらず|としても|にしても|にせよ|にしろ|かどうか|と|って|か|ね|よ|な|よね|さ|ぞ|ぜ|わ)$/;
const CLAUSE_ENDING_RE = /^(?:けど|けれど|けれども|ので|のに|ても|たら|れば|なら|ならば|ものの|くせに|くせして|つつ|から|し|ながら|ば|にもかかわらず|にも関わらず|だからといって|としても|にしても|にせよ|にしろ|ものなら|かどうか|ですが|ますが|でしたが|ましたが|ですけど|ますけど|でしたけど|ましたけど|んだけど|んですけど|んですが)$/;
const SENTENCE_STARTER_RE = /^(?:でも|しかし|だから|では|じゃあ|じゃ|まあ|まず|そして|それで|ところで|また|なお|ただし|つまり|一方|一方で|それに|それでは|というのも|なぜなら|ただ|もっとも|ちなみに|さらに|次に|要するに|言い換えれば|例えば|たとえば|実際に|確かに|もちろん|やはり|結局|とはいえ|だとすれば|それから|それなら|だったら|だとすると|その上|そのうえ|しかも|おまけに|逆に|反対に|とにかく|いずれにしても|要は|ようするに|具体的には|実際は|あるいは|または|もしくは|ところが|だが|ですから|けれど|けれども|あのね|ええと|えっと|その代わり|そのかわり|そのくせ|その上で|そのうえで)$/;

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

    if (!HAS_PUNCTUATION_RE.test(token) && CLAUSE_ENDING_RE.test(token) && index > 0) {
      const previous = outputs[index - 1];
      const next = tokens[index + 1] ?? '';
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
