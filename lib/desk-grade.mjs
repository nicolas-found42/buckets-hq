import { CRITERIA, met } from '../studio/rubric.mjs';

// Four observable checks per section of research/page-study.md. This estimate
// uses the current Jev pass. It cannot clear rights or verify a game or source.
const groups = [
  ['Angle', 20, ['cover_specific', 'idea_clear', 'idea_narrow', 'idea_mismatch']],
  ['Copy', 15, ['write_voice', 'write_stock', 'write_cliche', 'write_filler']],
  ['Evidence', 20, ['trust_detail', 'trust_context', 'trust_credit', 'trust_rumor']],
  ['Media selection', 20, ['feel_pair', 'look_stretched', 'car_varied', 'fit_face_edit']],
  ['Art direction', 15, ['look_signature', 'look_consistent', 'look_overlap', 'cover_focal']],
  ['Phone review', 10, ['cover_readable', 'car_short', 'car_second', 'car_one_each']],
];
const criteria = new Map(CRITERIA.map(c => [c.id, c]));
export function deskGrade(probabilities) {
  const sections = [];
  for (const [name, weight, ids] of groups) {
    const missed = [];
    for (const id of ids) {
      const value = probabilities[id];
      if (!Number.isFinite(value) || value < 0 || value > 1) return null;
      if (!met(criteria.get(id), value)) missed.push(id);
    }
    sections.push({ name, weight, points: 4 - missed.length, missed });
  }
  return { total: Math.round(sections.reduce((n, x) => n + x.weight * x.points / 4, 0)), sections };
}
