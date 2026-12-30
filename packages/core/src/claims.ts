/**
 * Atomic claim extraction with attribution (PRJ-5651, PRJ-5652).
 *
 * Deterministic and metadata-only: it reads the headline and short excerpt we are allowed to hold. Every claim is a
 * verbatim span of its field, so anything downstream can check it against the text. Grammar is approximated with a
 * verb list, so an unusual sentence yields no claim rather than an invented one.
 */
import { AtomicClaimSchema, CLAIMS_VERSION, CLAIM_MIN_CONFIDENCE, type AtomicClaim, type ClaimAttributionType, type ClaimExtraction, type QuarantinedClaim } from "@biaslens/shared";
import { sha256Hex } from "./hash";
import { extractNamedEntities } from "./ner";
import { extractNumericClaims } from "./numericClaims";

type Field = "headline" | "excerpt";
type Strength = "strong" | "neutral" | "weak";
interface Span { start: number; end: number }

const words = (s: string) => s.trim().split(/\s+/);

/** Verbs that report what someone said. The strength is how firmly the verb presents the claim as true. */
const SPEECH: Record<Strength, string[]> = {
  strong: words("confirm confirms confirmed reveal reveals revealed admit admits admitted show shows showed find finds found announce announces announced acknowledge acknowledges acknowledged"),
  neutral: words("say says said tell tells told warn warns warned state states stated add adds added explain explains explained argue argues argued believe believes believed think thinks thought predict predicts predicted report reports reported declare declares declared"),
  weak: words("claim claims claimed allege alleges alleged suggest suggests suggested insist insists insisted accuse accuses accused fear fears feared deny denies denied"),
};
const SPEECH_STRENGTH = new Map<string, Strength>((Object.keys(SPEECH) as Strength[]).flatMap((k) => SPEECH[k].map((v) => [v, k] as [string, Strength])));
/** Speech verbs that can close a sentence after a comma: "..., says minister" / "..., poll suggests". */
const TRAILING_VERB = "says?|said|warns?|warned|claims?|claimed|suggests?|suggested|finds?|found|shows?|showed|reveals?|revealed|admits?|admitted|reports?|reported|confirms?|confirmed|insists?|insisted|alleges?|alleged|predicts?|predicted";
/** Verbs that introduce a claim with no "that": "Minister says X". "show/find/announce" take plain objects too often. */
const LEADING_VERB = "says?|said|warns?|warned|claims?|claimed|suggests?|suggested|admits?|admitted|insists?|insisted|alleges?|alleged|believes?|believed|predicts?|predicted|argues?|argued";
const THAT_VERB = `${LEADING_VERB}|confirms?|confirmed|reveals?|revealed|finds?|found|shows?|showed|announces?|announced|told|tells|reports?|reported|states?|stated|denies|denied`;

const ALLEGATION = /\b(?:alleged(?:ly)?|allegations?|accuses|accused\b[^.]* of|accused of|suspected of|reportedly|on suspicion of|purported(?:ly)?|unconfirmed)\b/i;
const PREDICTION = /\b(?:will|won['’]t|would|could|may|might|set to|expected to|likely to|poised to|forecast to|on course to|plans? to)\b/i;
const NEGATION = /\b(?:not|no|never|nobody|none|without|[a-z]+n['’]t|cannot|denie[sd]|deny|refuses? to|fails? to|failed to)\b/i;
const QUESTION_OR_ADVICE = /^(?:how|why|what|when|where|who|which|can|could|should|will|would|is|are|was|were|does|do|did|has|have)\b[^.]*\?|^(?:how to|how|why|what to|what|where to|when)\b|^(?:quiz|watch|listen|in pictures|cartoon|letters?|obituary|crossword)\b|^(?:the )?\d* ?best\b/i;

const VERB_BASES = words(`abandon accept accuse achieve acquire act add address admit adopt advance agree allow alter announce appeal appear appoint approve argue arrest arrive ask assault attack attract avoid award
back ban bar battle beat become begin believe blame block blow boost borrow brace brand break bring build burn buy call cancel capture carry catch cause celebrate challenge change charge chase claim clash clear climb close collapse collect combat come condemn confirm consider contain continue convict cost crash create criticise criticize cross crush cut
damage deal decide declare decline defeat defend delay delete deliver demand deny deploy destroy detain detect develop die disappear discover dismiss divide drag draw drive drop dump ease edge elect eliminate emerge end endorse enter enthrone escape evacuate evict examine expand expect expel explain explode expose extend
face fail fall fear feed fight file find fine finish fire fix flee fly follow force forecast form free freeze fund gain gather get give go grant grab grow halt hand head heal hear help hide hit hold honour host hunt hurt identify impose improve increase inflict inform injure inspire introduce invest investigate involve issue jail join jump keep kill kick
lack land launch lead leak learn leave lift like limit link list lose lower make mark meet merge miss mock mount move murder name narrow near need neglect nominate offer open oppose order oust overturn overwhelm own pass pay perform pick place plan play plead pledge plunge postpone predict prepare present prevent promise prompt propose protect protest prove pull push put
quash quit raise reach react read receive recall recover reduce refuse regain reject release relax remain remove reopen repeal replace report request require rescue reschedule resign resist resolve respond restore restrict resume retain retire return reveal review ride rise rob rule run rush save say scrap seal search secure see seek seize sell send sentence serve set settle shake share shift shoot show shut sign signal sink slam slash slow smash soar speak spark spend split spot squeeze stab stage stand stare start stay steal step stop storm strand strike strip struggle stun submit succeed sue suffer suggest suspect suspend swap swear sweep swim swing
tackle take talk target tell test testify think threaten throw tighten top toss toughen trade trap treat trigger trim try tumble turn uncover unveil update upgrade upset urge use vote vow wait walk want warn wear weigh welcome widen win withdraw witness wobble work worry wound wreck write yield
annul axe blast boast brief chair clinch complain concede conduct convert deepen defy demolish depart deport derail describe disclose disrupt ditch donate double earn embrace enable encourage engage enjoy ensure establish exceed exchange execute exit expire flood fuel hack hail handle hospitalise ignore indict infect inspect install intervene invite justify knock loom lure manage march marry match mourn mull occupy operate organise pause permit persuade plague pose post pour praise press probe produce prosecute provide provoke publish punish purchase qualify question race rally rank rebuild recommend record recruit renew repair represent revive roll sack score scramble shed shock spill spur star steer support surge surrender survive tap tear tease thank topple tour track train transfer transform travel unite unlock visit waste watch weaken
airlift assume caution complete conclude criminalise expedite falter ink intensify let manoeuvre plunder prioritise project rage rap reflect register reveal skid spar stumble trade
descend disapprove erupt feel inaugurate rejoin undergo appeal cease flock mourn oversee pledge reignite stick topple tout vie`);
const IRREGULAR = words(`is are was were has have had been be does did became began beat blew bought broke brought built burnt came caught chose cost cut drew drove fell fed felt fled flew fought found froze gave got grew heard held hid hit hurt kept knew laid led left lost made met paid put quit ran rang read rode rose said sang sank sat saw sent set shook shot shut slid sold spent spoke split stole stood struck stuck stung sued swam swept swore swung threw told took tore understood went woke won wore wrote written taken given driven stolen broken shown beaten hung thrown thought dead can must cannot can't can’t won't won’t isn't isn’t aren't aren’t wasn't wasn’t didn't didn’t doesn't doesn’t don't don’t will would could may might should`);
const AUX = new Set(words("is are was were be been has have had can cannot can't can’t could may might must should will would won't won’t did didn't didn’t does doesn't doesn’t do don't don’t isn't isn’t aren't aren’t wasn't wasn’t to not set expected due likely"));
const VERBS = new Set(IRREGULAR);
/** Forms that are as often nouns in headlines ("strikes", "plans"): only used when no clear verb is present. */
const AMBIGUOUS = new Set<string>();
const VOWEL = /[aeiou]/;
for (const b of VERB_BASES) {
  const s = /(?:s|sh|ch|x|z|o)$/.test(b) ? `${b}es` : /[^aeiou]y$/.test(b) ? `${b.slice(0, -1)}ies` : `${b}s`;
  const doubled = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(b) || ["admit", "commit", "submit", "expel", "cancel"].includes(b);
  const ed = b.endsWith("e") ? `${b}d` : /[^aeiou]y$/.test(b) ? `${b.slice(0, -1)}ied` : doubled ? `${b}${b.slice(-1)}ed` : `${b}ed`;
  VERBS.add(ed);
  VERBS.add(b);
  VERBS.add(s);
  if (VOWEL.test(b)) { AMBIGUOUS.add(b); AMBIGUOUS.add(s); }
}
/** Present-tense forms rarely used as nouns, so they can be trusted straight away. */
for (const v of words("accept accepts accuses achieves adds admits adopts agree agrees allows alters announces appears appoints approve approves argues arrives asks attracts avoids becomes begins believes blames brings builds buys cancels captures carries catches celebrates chooses claims clears closes condemns confirms considers contains continues creates criticises criticizes crushes decides declares defeats defends delivers denies deploys destroys detains detects develops die dies disappears discovers dismisses divides elects eliminates emerges endorses enters enthrones escapes evicts examines expands expects expels explains exposes extends faces fail fails feeds finds flees follows gains gathers gets gives goes grants grows heals hears helps hides hits holds identifies imposes improves increases inspires introduces investigates involves joins keeps kill kills lacks launches leads learns leaves loses lowers makes meets merges mocks moves needs neglects nominates opens opposes ousts overturns passes pays performs pleads pledges plunges postpones predicts prepares presents prevents promises prompts proposes protects proves pulls puts quits raises reaches reacts receives recovers reduces refuses regains rejects releases remains removes reopens repeals replaces requires resigns resists resolves responds restores restricts resumes retains retires reveals rises runs says seals secures sees seeks seizes sells sends serves settles shakes shows signs slams slashes slows smashes soars speaks stabs stands starts stays steals stops strips stuns submits succeeds sues suffers suggests suspends swims tackles takes talks tells testifies thinks threatens throws tightens tries tumbles turns uncovers unveils urges wants warns wears weighs welcomes widens wins withdraws works worries writes steal take come become make get give tell say see seek keep go bring buy sell send find discover believe think want know ask publish provide provoke produce describe chairs ignores operates survives breaks criticise criticize assumes completes concludes expedite prioritise ensure falter falters intensify intensifies reflect reflects registers erupt erupts descend descends disapprove disapproves enter feel feels inaugurate inaugurates rejoin rejoins undergo undergoes warn shares stick sticks predict")) AMBIGUOUS.delete(v);

const BARE_VERBS = new Set(VERB_BASES.filter((b) => !AMBIGUOUS.has(b)));
const DETERMINERS = new Set(words("a an the this that these those his her its their our my your new old more most some any no every each of in on at for from with by over under into against between about amid despite during ahead"));
const CONNECTORS = /\s+(?:as|while|after|before|but|when|and|because|though|although|until)\s+|\s*;\s+|\s+[–—-]\s+/gi;
const TIME = /\b(?:(?:last|next|this|earlier this|later this) (?:week|month|year|summer|winter|spring|autumn|weekend)|today|tonight|tomorrow|yesterday|overnight|(?:on )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:in |by |since |until )(?:(?:january|february|march|april|may|june|july|august|september|october|november|december)(?: \d{4})?|(?:19|20)\d{2})|in the new year|(?:first|second|third|\d+(?:st|nd|rd|th)) (?:time )?(?:day|week|month|year)s?|after \d+ (?:years|months|days|weeks))\b/i;

interface Token extends Span { word: string }

function tokensOf(text: string, base = 0): Token[] {
  return [...text.matchAll(/[A-Za-z0-9£$€₹%][\w.,'’&£$€%/-]*/g)].map((m) => {
    const word = m[0].replace(/[.,'’]+$/, "");
    return { word, start: base + m.index, end: base + m.index + word.length };
  });
}

function trimSpan(text: string, span: Span): Span {
  let { start, end } = span;
  while (start < end && /[\s,;:–—-]/.test(text[start])) start++;
  while (end > start && /[\s,;:.!–—-]/.test(text[end - 1])) end--;
  return { start, end };
}

/** Quoted spans. A single quote counts only at a word edge, so apostrophes ("Trump's", "can't") are not quotes. */
export function quotedSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const re of [/[“"]([^”"]{2,300})[”"]/g, /(?<![A-Za-z0-9])[‘']((?:[^‘’']|[’'](?=[A-Za-z])){2,300})[’'](?![A-Za-z0-9])/g]) {
    for (const m of text.matchAll(re)) {
      const span = { start: m.index, end: m.index + m[0].length };
      if (!spans.some((s) => span.start < s.end && span.end > s.start)) spans.push(span);
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

const inside = (pos: number, spans: Span[]) => spans.some((s) => pos > s.start && pos < s.end - 1);

function sentencesOf(text: string, quotes: Span[]): Span[] {
  const out: Span[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?]+["”’']?\s+(?=["“‘']?[A-Z0-9£$€])/g)) {
    const before = text.slice(start, m.index);
    if (inside(m.index, quotes) || /\b(?:Mr|Mrs|Ms|Dr|Prof|Sir|St|Co|Rs|No|vs?|U\.S|U\.N|U\.K|[A-Z])$/.test(before)) continue;
    out.push({ start, end: m.index + m[0].trimEnd().length });
    start = m.index + m[0].length;
  }
  if (start < text.length) out.push({ start, end: text.length });
  return out;
}

const NOUN_BEFORE_TO = new Set(words("ground grounds bid bids plan plans way ways time chance effort efforts move moves call calls pressure plea right bill power attempt attempts deal race"));
const PLURAL = new Set(words("police people men women children staff mps they we you i"));

/** Index of the main verb, or -1. Skips relative clauses, reduced participles and noun uses of ambiguous words. */
function findVerb(tokens: Token[], text: string): number {
  let ambiguous = -1;
  for (let i = 1; i < tokens.length; i++) {
    const w = tokens[i].word.toLowerCase();
    const before = tokens[i - 1].word;
    const prev = before.toLowerCase();
    const next = tokens[i + 1]?.word.toLowerCase() ?? "";
    if (["who", "which", "that", "whose", "where"].includes(w)) {
      // Skip the relative clause's own verb, then carry on.
      const own = tokens.findIndex((t, j) => j > i && VERBS.has(t.word.toLowerCase()));
      if (own < 0) break;
      i = own;
      while (i + 1 < tokens.length && AUX.has(tokens[i].word.toLowerCase())) i++;
      continue;
    }
    if (w === "to" && VERBS.has(next)) {
      if (ambiguous < 0 && !NOUN_BEFORE_TO.has(prev) && !/ing$/.test(prev)) return i;
      i++; // an infinitive is not the main verb
      continue;
    }
    if (!VERBS.has(w) || /[A-Z]/.test(tokens[i].word[0]) || DETERMINERS.has(prev) || /['’]s?$/.test(text.slice(tokens[i - 1].start, tokens[i].start).trim().replace(/[‘“"]$/, ""))) continue;
    if (!AMBIGUOUS.has(w)) {
      // "Trump strikes Cuba, killing": keep the earlier verb when a break separates them.
      if (ambiguous >= 0 && (/[,–—:]/.test(text.slice(tokens[ambiguous].end, tokens[i].start)) || (/(?:ed|led|en|un)$/.test(w) && /^[A-Z]/.test(tokens[ambiguous - 1].word)))) return ambiguous;
      // "Number of people killed in Gaza passes 75,000": the participle describes the subject, "passes" is the verb.
      if (/(?:ed|en|led|ung)$/.test(w)) {
        const later = tokens.findIndex((t, j) => j > i + 1 && /s$/.test(t.word) && !/[A-Z]/.test(t.word[0]) && VERBS.has(t.word) && !AMBIGUOUS.has(t.word) && !AUX.has(t.word));
        if (later > 0 && !/[,;:–—]/.test(text.slice(tokens[i].end, tokens[later].start)) && !DETERMINERS.has(tokens[later - 1].word.toLowerCase())) return later;
      }
      return i;
    }
    // "successfully tests": an adverb in front marks a verb.
    if (/[a-z]ly$/.test(prev) && prev !== "family" && prev !== "only") return i;

    // Agreement: "officials plan" but not "master plan".
    if (!w.endsWith("s") && !/s$/.test(prev) && !PLURAL.has(prev) && !/^[A-Z]/.test(before)) continue;
    // "powerful storms target": of two in a row, the second is the verb.
    if (VERBS.has(next) && !AUX.has(next) && !(w.endsWith("s") && /^[A-Z]/.test(before)) && !/^[A-Z]/.test(tokens[i + 1].word)) continue;
    if (ambiguous < 0) ambiguous = i;
  }
  // "Tube strike", "seat-sharing talks": an ambiguous word ending the clause is a verb only after a plural ("tensions rise").
  if (ambiguous === tokens.length - 1 && (/s$/.test(tokens[ambiguous].word) || /^[A-Z].*[^s]$/.test(tokens[ambiguous - 1].word))) return -1;
  return ambiguous;
}

interface Frame {
  claim: Span;
  speaker: string | null;
  verb: string | null;
  /** "Minister says X as Y": only X is the minister's. */
  leading?: boolean;
}

const cleanSpeaker = (s: string) => s.replace(/^[\s,–—:-]+|[\s,–—:.-]+$/g, "").replace(/^(?:but|and|as|while)\s+/i, "").slice(0, 120) || null;

/** Separate who is speaking from what is claimed. */
function frameOf(text: string, sentence: Span, quotes: Span[]): Frame {
  const s = text.slice(sentence.start, sentence.end).replace(/[.!]+$/, "");
  const at = (from: number, to: number): Span => trimSpan(text, { start: sentence.start + from, end: sentence.start + to });
  const make = (claim: Span, speaker: string | null, verb: string | null): Frame => ({ claim, speaker: speaker && cleanSpeaker(speaker), verb: verb?.toLowerCase() ?? null });
  const outside = (index: number) => !inside(sentence.start + index, quotes);
  let m: RegExpMatchArray | null;

  if ((m = s.match(/^according to ([^,]{2,80}),\s+/i))) return make(at(m[0].length, s.length), m[1], "according to");
  if ((m = s.match(/,?\s+according to ([^,]{2,100})$/i)) && outside(m.index!)) return make(at(0, m.index!), m[1], "according to");
  // "Claim, says speaker" and "Claim, poll suggests"
  if ((m = s.match(new RegExp(`(?:,|\\s[–—-])[”"’']?\\s+(${TRAILING_VERB})\\s+([^,;]{2,80})(?:;.*)?$`, "i"))) && outside(m.index!)) return make(at(0, m.index! + (/[”"’']/.test(s[m.index! + 1] ?? "") ? 2 : 0)), m[2], m[1]);
  if ((m = s.match(new RegExp(`(?:,|\\s[–—-])[”"’']?\\s+([^,–—]{2,80}?)\\s+(${TRAILING_VERB})$`, "i"))) && outside(m.index!)) return make(at(0, m.index! + (/[”"’']/.test(s[m.index! + 1] ?? "") ? 2 : 0)), m[1], m[2]);
  if ((m = s.match(/\s[–—-]\s(?:report|study|poll|survey)$/i))) return make(at(0, m.index!), m[0], null);
  // "Speaker says (that) claim"
  m = s.match(new RegExp(`^(.{2,120}?)\\s+(?:(${THAT_VERB})\\s+(?:[a-z]+\\s+)?that|(${LEADING_VERB}))\\s+(?=\\S+\\s+\\S)`, "i"));
  if (m && outside(m[1].length + 1) && !CLAUSE_IN_SPEAKER.test(m[1])) {
    const claim = at(m[0].length, s.length);
    if (!/^(?:to|for|on|about|of|over|against|he|yes|no|goodbye|sorry)\b(?!\s+(?:has|is|was|will|had|did|would))/i.test(text.slice(claim.start, claim.end)) || /^he\b/i.test(text.slice(claim.start, claim.end))) return { ...make(claim, m[1], m[2] ?? m[3]), leading: true };
  }
  return make(at(0, s.length), null, null);
}

/** Break a sentence at colons, dropping topic labels ("2027 polls: ...") and reading "Speaker: 'quote'" / "Claim: Speaker". */
function segments(text: string, sentence: Span, quotes: Span[]): Frame[] {
  const s = text.slice(sentence.start, sentence.end);
  for (const m of s.matchAll(/:\s+|\s+[–—-]\s+/g)) {
    const cut = sentence.start + m.index;
    if (inside(cut, quotes)) continue;
    const left = trimSpan(text, { start: sentence.start, end: cut });
    const right = trimSpan(text, { start: cut + m[0].length, end: sentence.end });
    const lt = text.slice(left.start, left.end);
    const rt = text.slice(right.start, right.end);
    const has = (t: string) => findVerb(tokensOf(t), t) > 0;
    const quoteOf = (span: Span) => quotes.find((q) => q.start <= span.start && q.end >= span.end);
    const rq = m[0].startsWith(":") ? quoteOf(right) : undefined;
    if (rq) {
      const claim = { start: rq.start + 1, end: rq.end - 1 };
      return has(lt) ? [frameOf(text, left, quotes), { claim, speaker: null, verb: null }] : [{ claim, speaker: cleanSpeaker(lt), verb: null }];
    }
    const lq = quoteOf(left);
    if (!lq && !m[0].startsWith(":")) continue;
    if (lq) return [{ claim: { start: lq.start + 1, end: lq.end - 1 }, speaker: null, verb: null }, ...segments(text, right, quotes)];
    if (/^(?:report|study|poll|survey|source|sources)$/i.test(rt) || (has(lt) && !has(rt) && rt.length <= 50 && /^[A-Z]/.test(rt))) return [{ claim: left, speaker: rt, verb: null }];
    if (!has(lt)) return segments(text, right, quotes);
    return [frameOf(text, left, quotes), ...segments(text, right, quotes)];
  }
  return [frameOf(text, sentence, quotes)];
}
const CLAUSE_IN_SPEAKER = /[,:;]|\s(?:as|after|while|before|when)\s/i;

/** Split a clause at connectors only when both halves carry their own verb. */
interface Clause { span: Span; inherit: boolean; joiner: string }

function splitClauses(text: string, span: Span, quotes: Span[]): Clause[] {
  const body = text.slice(span.start, span.end);
  CONNECTORS.lastIndex = 0;
  for (const m of body.matchAll(CONNECTORS)) {
    if (inside(span.start + m.index, quotes)) continue;
    const left = trimSpan(text, { start: span.start, end: span.start + m.index });
    const right = trimSpan(text, { start: span.start + m.index + m[0].length, end: span.end });
    const lt = tokensOf(text.slice(left.start, left.end), 0);
    const rt = tokensOf(text.slice(right.start, right.end), 0);
    if (rt.length < 2 || !lt.length || /^(?:and |but )?(?:what|how|why|where|whether|including|here)\b/i.test(text.slice(right.start, right.end))) continue;
    const joiner = m[0].trim().toLowerCase();
    const first = rt[0].word.toLowerCase();
    const rightText = text.slice(right.start, right.end);
    // "Jammu and Kashmir" is one name.
    if (joiner === "and" && /^[A-Z]/.test(lt[lt.length - 1].word) && /^[A-Z]/.test(rt[0].word)) continue;
    if (findVerb(lt, text.slice(left.start, left.end)) < 1) {
      // "Devastation as kart stolen": the claim is the second half.
      if ((joiner === "as" || joiner === "after") && !lt.some((t) => /ing$/.test(t.word)) && findVerb(rt, rightText) > 0) return splitClauses(text, right, quotes);
      continue;
    }
    // "after prisoner swap", "after rushing demolition": a noun phrase or participle, not a second claim.
    const rv = findVerb(rt, rightText);
    if (["after", "before", "while"].includes(joiner) && (/ing$/.test(first) || (rv === rt.length - 1 && AMBIGUOUS.has(rt[rv].word.toLowerCase())))) continue;
    const inherit = (joiner === "and" || joiner === "but") && VERBS.has(first) && !/[A-Z]/.test(rt[0].word[0]) && !/ing$/.test(first) && (!AMBIGUOUS.has(first) || findVerb(rt, rightText) < 0);
    if (!inherit && (rv < 1 || (joiner === "and" && rt[rv].word === "to"))) continue;
    return [{ span: left, inherit: false, joiner: "" }, ...splitClauses(text, right, quotes).map((c, i) => (i === 0 ? { ...c, inherit, joiner } : c))];
  }
  return [{ span, inherit: false, joiner: "" }];
}

function unquote(text: string, span: Span): Span {
  let { start, end } = span;
  if (/["“‘']/.test(text[start])) start++;
  if (end > start && /["”’']/.test(text[end - 1])) end--;
  return trimSpan(text, { start, end });
}

const RULE = "sentence split; speaker/verb framing (says, according to, colon quote); clause split where both halves have a verb; verb-list subject-predicate-object; schema check, one retry with optional fields dropped, then quarantine";

/** A claim that still holds two subject-verb clauses is not atomic. */
export function isAtomic(text: string): boolean {
  return splitClauses(text, { start: 0, end: text.length }, quotedSpans(text)).length === 1;
}

function claimsInField(field: Field, text: string, claims: AtomicClaim[], quarantined: QuarantinedClaim[]): void {
  const quotes = quotedSpans(text);
  for (const sentence of sentencesOf(text, quotes)) {
    const raw = trimSpan(text, sentence);
    const sentenceText = text.slice(raw.start, raw.end);
    if (sentenceText.length < 8 || QUESTION_OR_ADVICE.test(sentenceText) || /\?["”’']?$/.test(sentenceText)) continue;
    // "Exclusive:" and "Live:" are labels, not speakers.
    const label = /^(?:live|exclusive|breaking|revealed|video|analysis|opinion|the latest|first thing|[^:]{2,60} updates)\s*:\s+/i.exec(sentenceText);
    if (/^(?:here['’]?s|[a-z]+n['’]t|all|stop)\b/i.test(sentenceText)) continue;
    // "Expedite road project, says chief" is an instruction.
    if (BARE_VERBS.has(tokensOf(sentenceText)[0]?.word.toLowerCase() ?? "")) continue;
    const tail = /\s[–—-]\s+here['’]?s\b.*$/i.exec(sentenceText);
    // "As storm nears, city shuts schools" reads as two clauses; without the comma it is too ambiguous to split.
    const opener = /^(?:as|after|while|when|before)\s+/i.exec(sentenceText);
    if (opener && !sentenceText.includes(", ")) continue;
    const from = raw.start + (label ?? opener ?? [""])[0].length;
    const to = tail ? raw.start + tail.index : raw.end;
    const parts = opener ? [{ start: from, end: raw.start + sentenceText.indexOf(", ") }, { start: raw.start + sentenceText.indexOf(", ") + 2, end: to }] : [{ start: from, end: to }];
    for (const segment of parts.flatMap((p) => segments(text, trimSpan(text, p), quotes))) {
    let frame = segment;
    let lastSubject: string | null = null;
    for (const clause of splitClauses(text, frame.claim, quotes)) {
      if (frame.leading && ["as", "while", "but", ";", "–", "—", "-"].includes(clause.joiner)) frame = { claim: clause.span, speaker: null, verb: null };
      let span = trimSpan(text, clause.span);
      const quoted = quotes.some((q) => q.start <= span.start && q.end >= span.end);
      if (quoted) span = unquote(text, span);
      const body = text.slice(span.start, span.end);
      const tokens = tokensOf(body);
      const vi = clause.inherit && lastSubject ? 0 : findVerb(tokens, body);
      if (/^[a-z]+n['’]t\b/i.test(body) || vi < 0 || (!clause.inherit && vi === 0) || tokens.length < 2) continue;
      let ve = vi;
      while (AUX.has(tokens[ve].word.toLowerCase()) && ve + 1 < tokens.length && ve - vi < 4 && (AUX.has(tokens[ve + 1].word.toLowerCase()) || VERBS.has(tokens[ve + 1].word.toLowerCase()) || /^[a-z]+(?:ed|ing)$/.test(tokens[ve + 1].word))) ve++;
      const subject: string = clause.inherit && lastSubject ? lastSubject : body.slice(0, tokens[vi].start).replace(/[\s,:–—‘“"'-]+$/, "").replace(/^[‘'“"\s]+/, "").replace(/\s+(?:likely|set|due|expected)$/i, "");
      const predicate = body.slice(tokens[vi].start, tokens[ve].end);
      const object = body.slice(tokens[ve].end).replace(/^[\s,’'”"]+(?=\s)/, "").trim() || null;
      lastSubject = subject;
      const alleged = ALLEGATION.test(body) || (frame.verb !== null && /^(?:alleg|claim|accus)/.test(frame.verb));
      const type: ClaimAttributionType = alleged ? "allegation" : quoted ? "attributed_quote" : frame.speaker ? "reported_claim" : "outlet_assertion";
      const predicted = PREDICTION.test(body.slice(Math.max(0, tokens[vi].start - 10), tokens[ve].end + 14)) || /^to\b/i.test(predicate) || /^(?:predict|forecast)/.test(frame.verb ?? "");
      const base = {
        claimId: `clm_${sha256Hex(`${field}|${span.start}|${body}`).slice(0, 16)}`,
        field,
        start: span.start,
        end: span.end,
        text: body,
        subject,
        subjectInherited: clause.inherit,
        predicate,
        object,
        values: [] as AtomicClaim["values"],
        time: null as string | null,
        location: null as string | null,
        modality: alleged ? ("alleged" as const) : predicted ? ("predicted" as const) : ("asserted" as const),
        negated: NEGATION.test(body),
        attribution: { type, speaker: frame.speaker, verb: frame.verb, strength: frame.verb ? (SPEECH_STRENGTH.get(frame.verb) ?? "neutral") : null },
        confidence: Math.round((0.85 - (AMBIGUOUS.has(tokens[vi].word.toLowerCase()) ? 0.25 : 0) - (vi > 8 ? 0.2 : 0) - (clause.inherit ? 0.1 : 0) - (tokens.length > 25 ? 0.1 : 0)) * 100) / 100,
      };
      const place = extractNamedEntities(body).entities.find((e) => e.type === "place" && e.mentions.some((x) => /\b(?:in|at|near|across|off|around|outside)\s+(?:[\w'’-]+\s+){0,1}$/i.test(body.slice(0, x.start))));
      const full = {
        ...base,
        values: extractNumericClaims(body).claims.slice(0, 12).map((v) => ({ kind: v.kind, raw: v.raw, canonical: v.canonical })),
        time: TIME.exec(body)?.[0] ?? null,
        location: place?.name ?? null,
      };
      const problems = (c: unknown): string[] => {
        const r = AtomicClaimSchema.safeParse(c);
        const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join(".") || "claim"}: ${i.message}`);
        return isAtomic(body) ? issues : [...issues, "not atomic"];
      };
      if (!problems(full).length) claims.push(full);
      else {
        const reasons = problems(base);
        if (!reasons.length) claims.push(base);
        else quarantined.push({ field, text: body.slice(0, 200), reasons });
      }
    }
    }
  }
}

/** Claims at or above CLAIM_MIN_CONFIDENCE are safe to act on; the rest are shown for inspection only. */
export function usableClaims(e: ClaimExtraction): AtomicClaim[] {
  return e.claims.filter((c) => c.confidence >= CLAIM_MIN_CONFIDENCE);
}

/** Extract atomic claims. Pure and repeatable: the same text always gives the same ids. Never throws. */
export function extractClaims(input: { title: string; excerpt?: string | null }): ClaimExtraction {
  const claims: AtomicClaim[] = [];
  const quarantined: QuarantinedClaim[] = [];
  for (const [field, text] of [["headline", input.title], ["excerpt", input.excerpt]] as [Field, string | null | undefined][]) {
    if (!text) continue;
    try {
      claimsInField(field, text, claims, quarantined);
    } catch (err) {
      quarantined.push({ field, text: text.slice(0, 200), reasons: [`extractor error: ${err instanceof Error ? err.message : "unknown"}`] });
    }
  }
  return { version: CLAIMS_VERSION, claims, quarantined, provenance: { version: CLAIMS_VERSION, rule: RULE, inputHash: sha256Hex(`${input.title}\n${input.excerpt ?? ""}`).slice(0, 16) } };
}

/** Blank out other people's words, keeping offsets, so wording checks see only the outlet's own text. */
export function maskAttributed(text: string): string {
  let out = text;
  for (const s of attributedSpans(text)) out = out.slice(0, s.start) + " ".repeat(s.end - s.start) + out.slice(s.end);
  return out;
}

/** Parts of the text that are someone else's words: quotes, and claims made by a named speaker. */
export function attributedSpans(text: string): Span[] {
  const quotes = quotedSpans(text);
  const spans = quotes.slice();
  for (const sentence of sentencesOf(text, quotes)) {
    for (const frame of segments(text, trimSpan(text, sentence), quotes)) {
      if (!frame.speaker) continue;
      const own = frame.leading ? splitClauses(text, frame.claim, quotes) : [];
      const cut = own.findIndex((c) => ["as", "while", "but", ";", "–", "—", "-"].includes(c.joiner));
      spans.push(cut > 0 ? { start: frame.claim.start, end: own[cut - 1].span.end } : frame.claim);
    }
  }
  return spans;
}
