// Which slide fields hold words a reader sees. Everything else is a file, a credit or a setting.
const SETTINGS = new Set(['type', 'photo', 'cutout', 'credit', 'source', 'focus', 'art', 'file', 'find', 'wanted', 'cropX', 'cropY', 'duration', 'moment', 'start', 'mute', 'shape']);
/** The [field, value] pairs with words in them. `keep` names settings a caller wants as well. */
export const copyFields = (slide, keep = []) => Object.entries(slide || {}).filter(([k]) => !SETTINGS.has(k) || keep.includes(k));
