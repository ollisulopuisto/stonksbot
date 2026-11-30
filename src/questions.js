// Deterministic whole-question patterns, not price-level or prediction parsing.
// Cashtag extraction/sanitization and the three-symbol cap remain in bot.js.
const ticker = String.raw`\$([A-Za-z][A-Za-z0-9]{0,9}(?:[.-][A-Za-z0-9]{1,5})?)`;
const englishState = String.raw`(?:over\s+or\s+back|back\s+or\s+over|back|over|done)`;
const englishTail = String.raw`(?:\s+(?:yet|now|already|today|again|right\s+now))?`;
const finnishState = String.raw`(?:over\s+vai\s+back|back\s+vai\s+over|over|back|takaisin|palannut|pohjalla|ohi|nousussa|laskussa|(?:vielä\s+)?pelissä)`;
const finnishTail = String.raw`(?:\s+(?:jo|vielä|nyt|taas|tänään))?`;
const definitions = [
  String.raw`(?:is\s+)?${ticker}\s+(?:is\s+)?(?:still\s+|already\s+)?${englishState}${englishTail}`,
  String.raw`(?:what(?:'s|\s+is)\s+the\s+mood\s+(?:on|for)|how\s+is|how's)\s+${ticker}(?:\s+(?:doing|looking|today|now))?`,
  String.raw`(?:onko|joko)\s+${ticker}\s+(?:on\s+)?(?:(?:jo|vielä|nyt|taas)\s+)?${finnishState}${finnishTail}`,
  String.raw`${ticker}\s+(?:onko\s+|joko\s+)?(?:(?:jo|vielä|nyt|taas)\s+)?${finnishState}${finnishTail}`,
  String.raw`miltä\s+${ticker}\s+näyttää(?:\s+(?:nyt|tänään))?`,
  String.raw`miten\s+${ticker}\s+(?:menee|voi)(?:\s+(?:nyt|tänään))?`,
  String.raw`mikä\s+(?:on\s+)?${ticker}(?::n)?\s+(?:fiilis|tilanne)(?:\s+(?:nyt|tänään))?`,
];
const patterns = definitions.map(pattern => new RegExp(`^(?:(?:hey|please|hei|no|noh)[, ]+)?${pattern}(?:[, ]+(?:please|kiitos))?$`, 'iu'));
export function questionSymbols(plain) {
  const symbols = new Set();
  // Period separates sentences only before whitespace/end, not share classes.
  for (const sentence of plain.split(/[?!;\n]+|\.(?=\s|$)/u)) {
    const text = sentence.trim();
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match) { symbols.add(match[1].toUpperCase()); break; }
    }
  }
  return symbols;
}

// Flexible "how much has $X moved today" intent. Token based, cashtag required,
// one interrogative plus one movement word per sentence. Not a prediction parser.
const moveAsk = /\b(?:how\s+much|how\s+far|how\s+many\s+(?:percent|%|points)|what(?:'s|\s+is|\s+was)\s+the\s+(?:move|change)|has|have|did|is|paljonko|kuinka\s+paljon|miten\s+paljon|montako\s+prosenttia|mik(?:ä|a)\s+on)\b/iu;
const moveVerb = /\b(?:moved?|moving|up|down|changed?|gain(?:ed)?|lost|lose|rise|risen|fall|fallen|drop(?:ped)?|jump(?:ed)?|climb(?:ed)?|gone\s+(?:up|down)|move|liikkunut|liikkunu|liikahtanut|noussut|laskenut|muuttunut|pudonnut|romahtanut|hypännyt|(?:on\s+)?(?:muutos|liike))\b/iu;
const moveHow = /\b(?:how\s+much|how\s+far|how\s+many|what(?:'s|\s+is|\s+was)\s+the\s+(?:move|change)|paljonko|kuinka\s+paljon|miten\s+paljon|montako\s+prosenttia|mik(?:ä|a)\s+on)\b/iu;
// A cashtag plus today / tänään in the same sentence also asks for the day's move.
const todayWord = /(?:^|[^\p{L}])(?:today|tänään|tanaan)(?![\p{L}])/iu;
export function moveQuestionSymbols(plain) {
  const symbols = new Set();
  for (const sentence of plain.split(/[?!;\n]+|\.(?=\s|$)/u)) {
    const found = [...sentence.matchAll(new RegExp(ticker, 'giu'))];
    if (!found.length) continue;
    const rest = found.reduce((text, m) => text.replace(m[0], ' '), sentence);
    if (todayWord.test(rest) && rest.split(/\s+/).filter(Boolean).length <= 14) {
      for (const m of found) symbols.add(m[1].toUpperCase());
      continue;
    }
    if (found.length === 1 && moveHow.test(rest) && moveVerb.test(rest) && moveAsk.test(rest) && rest.split(/\s+/).filter(Boolean).length <= 14)
      symbols.add(found[0][1].toUpperCase());
  }
  return symbols;
}
