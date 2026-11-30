import type { Block, Content } from '../shared/model';

const mastheadFields = [
  { key: 'eyebrow', label: 'Edition label', preset: 'eyebrow' },
  { key: 'title', label: 'Message heading', preset: 'display' },
  { key: 'deck', label: 'Introduction', preset: 'deck' },
] as const;
export type MastheadField = (typeof mastheadFields)[number];

// Use the same identities in every editor that opens the same draft. Imported
// documents may already have blocks with these names.
export function mastheadRows(
  content: Content,
  keepEmpty?: MastheadField['key'],
) {
  const used = new Set(content.blocks.map((block) => block.id));
  return mastheadFields
    .filter((field) => content[field.key] || field.key === keepEmpty)
    .map((field) => {
      const prefix = 'masthead-' + field.key;
      let id = prefix;
      for (let suffix = 2; used.has(id); suffix++) id = prefix + '-' + suffix;
      const block: Block = {
        id,
        kind: 'heading',
        preset: field.preset,
        text: content[field.key],
      };
      return { field, block };
    });
}

export function promoteMasthead(content: Content): Content {
  return {
    eyebrow: '',
    title: '',
    deck: '',
    blocks: [
      ...mastheadRows(content).map(({ block }) => block),
      ...content.blocks,
    ],
  };
}

// A structural edit moves all opening lines into the block list. Merge all
// versions in that representation so an edit from a stale tab follows the move.
export function mergeableContent(
  base: Content,
  local: Content,
  remote: Content,
) {
  const opening = mastheadRows(base);
  const promoted = (content: Content) =>
    !content.title &&
    !content.eyebrow &&
    !content.deck &&
    opening.some(({ block }) =>
      content.blocks.some((item) => item.id === block.id),
    );
  return promoted(local) || promoted(remote)
    ? [base, local, remote].map(promoteMasthead)
    : [base, local, remote];
}
