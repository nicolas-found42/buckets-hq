export const spectrums = [
  'Public posture · Guarded ↔ Theatrical', 'Leadership · Quiet ↔ Vocal',
  'Media · Skeptical ↔ Diplomatic', 'Expression · Stoic ↔ Expressive',
  'Motivation · Craft ↔ Recognition',
];
export const verdicts = ['VERIFIED','PARTIALLY TRUE','EXAGGERATED','MYTH','UNVERIFIABLE'];
export const sections = {
  'Tactical and cultural impact':['Rules','Tactics','Institutions'],
  'Craft':['Signature move','Visual trademark','Defensive reaction','Craft lineage'],
  'Tension':['Public contrast'],
  'Behavior':spectrums,
  'Rituals':['Equipment','Habits','Training','Off-court style'],
  'Friction':['Triggers','Disputes','Burden'],
  'Beyond basketball':['Passions','Ventures','Culture'],
  'Voice':['Delivery','Lexicon 1','Lexicon 2','Lexicon 3'],
  'In their words':['Self 1','Self 2','Self 3'],
  'Witnesses':['Witness 1','Witness 2','Witness 3'],
  'Myth audit':['Claim 1','Claim 2','Claim 3'],
  'Lineage':['Foil','Mentor','Running mate','Descendants'],
};
export const categories = ['Books & biographies','Press & oral history','Broadcast & audio','Statistics & primary data'];

// The same decision governs rendering and export. Old checks were performed
// against pooled sources, so they cannot establish passage-level support.
export function evidenceStatus(fact) {
  if (!fact || fact.offlineFallback) return 'Context';
  const check = fact.jevCheck;
  if (check?.verdict === 'contradicts') return 'Contradicted';
  if (check?.verdict === 'unsupported' || fact.quoteUnmatchedInCorpus) return 'Unsupported';
  if (check?.verdict === 'partial') return 'Partial';
  if (!fact.autoPopulated) return 'Reference';
  if (check?.verdict !== 'supports' || !check.excerpt || !fact.url ||
      check.verbatim !== Boolean(fact.verbatim) || check.url !== fact.url || check.statement !== statement(fact)) return 'Pending';
  return 'Verified';
}

export function statement(fact) {
  return [fact.text, fact.speaker, fact.detail, fact.evidence].filter(Boolean).join(' · ');
}
