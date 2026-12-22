const RECENT_MESSAGES = 12;
const SUMMARY_LIMIT = 3600;
const ignoredWords = new Set(['about', 'after', 'could', 'have', 'need', 'please', 'should', 'that', 'their', 'then', 'this', 'what', 'when', 'will', 'with', 'would', 'your']);
const segmenter = new Intl.Segmenter(undefined, {granularity:'sentence'});

const words = text => (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(word => !ignoredWords.has(word));

export function conversationContext(messages, question) {
  const turns = messages.filter(message => ['user', 'assistant'].includes(message.role) && typeof message.content === 'string');
  const recent = turns.slice(-RECENT_MESSAGES).map(({role, content}) => ({role, content}));
  const queryWords = new Set(words(question));
  const older = turns.slice(0, -RECENT_MESSAGES).map(({role, content}, index) => {
    const prose = content.replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim();
    const sentences = Array.from(segmenter.segment(prose), item => item.segment);
    const ranked = sentences.map((sentence, position) => ({
      sentence: sentence.trim(), position,
      relevance: [...new Set(words(sentence))].filter(word => queryWords.has(word)).length,
    })).sort((a, b) => b.relevance - a.relevance || a.position - b.position);
    const excerpt = ranked.slice(0, role === 'user' ? 2 : 1).sort((a, b) => a.position - b.position)
      .map(item => item.sentence).join(' ');
    const line = excerpt ? `${role === 'user' ? 'User' : 'AutoFill'}: ${excerpt.length > 220 ? excerpt.slice(0, 219).trimEnd() + '…' : excerpt}` : '';
    return {line, index, score: (ranked[0]?.relevance || 0) * 4 + Number(role === 'user')};
  }).filter(turn => turn.line).sort((a, b) => b.score - a.score || b.index - a.index);

  let remaining = SUMMARY_LIMIT;
  const selected = [];
  const seen = new Set();
  for (const turn of older) {
    if (seen.has(turn.line) || turn.line.length + 1 > remaining) continue;
    selected.push(turn);
    seen.add(turn.line);
    remaining -= turn.line.length + 1;
  }
  const summary = selected.sort((a, b) => a.index - b.index).map(turn => turn.line).join('\n');
  return {recent, summary};
}
