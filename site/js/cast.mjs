// Read explicit cast statements from production notes. Buyer and motif fields
// may describe people who do not appear in the artwork.
const declaration = /^(?:[-・]\s*)?(登場キャラ(?:クター)?(?:の人数|数)?|キャラ(?:クター)?数|登場人物(?:の人数|数|の構成)?|キャラクター造形)\s*:\s*(.+)$/;
const quantity = /^(\d+)\s*(?:人|体|匹|名)?(?:\s*(?:[。.]|[（(].+?[）)]))?$/;
const multiple = /^(?:複数(?:の)?(?:人物|キャラ(?:クター)?|(?:成人(?:の)?)?[男女]性|[男女])|(?:成人の)?男女混合|各セル(?:は|を)別人)(?:$|[\s、。:(]|のみ|が登場)/;
const single = /^(?:単一(?:(?:の)?キャラ(?:クター)?(?:作品)?)?|同一人物|同一キャラクター|固定キャラクター)(?:$|[\s、。:(]|のみ|が登場)/;

export function hasMultipleCharacters(series, work) {
  const memos = [series.settings.rules, series.characterDesign?.text, work?.characterDesign?.text];
  const evidence = new Set();
  const exactCounts = new Set();
  for (const memo of memos) {
    for (const raw of (memo ?? '').normalize('NFKC').split(/\r?\n/)) {
      const line = raw.trim();
      const matched = line.match(declaration);
      const value = matched?.[2] ?? line;
      const count = matched && value.match(quantity);
      if (count) {
        const size = Number(count[1]);
        exactCounts.add(size);
        evidence.add(size > 1);
      } else if (multiple.test(value) || (matched && /^複数[。.]?$/.test(value))) evidence.add(true);
      else if (single.test(value)) evidence.add(false);
    }
  }
  return exactCounts.size <= 1 && evidence.size === 1 && evidence.has(true);
}
