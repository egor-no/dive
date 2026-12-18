import assert from 'node:assert/strict';

// Model a single native <details> using the attributes rendered by the diary.
export function diaryDisclosure(row, onToggle) {
  const match = row.match(/<details class="exercise-disclosure" data-id="([^"]+)"(?: data-records="([^"]+)")?><summary>Задания \(\d+\)<\/summary><\/details>/);
  assert.ok(match, 'Only the summary should be rendered while collapsed');
  return {
    dataset: { id: match[1], records: match[2] },
    matches: selector => selector === 'details.exercise-disclosure',
    childElementCount: 1,
    html: '',
    insertAdjacentHTML(position, html) {
      assert.equal(position, 'beforeend');
      this.html += html;
      this.childElementCount++;
    },
    toggle(open) {
      this.open = open;
      onToggle({ target: this });
      return this.html;
    },
  };
}
