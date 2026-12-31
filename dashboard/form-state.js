// Pure form dirty-state helper shared by dashboard views and unit tests.
// Only named controls participate in FormData submission; unnamed helper controls
// (such as inline writer/model pickers injected next to Save changes) never mark an idea dirty.
export function hasUnsavedFormEdits(form) {
  if (!form?.elements) return false;
  return Array.from(form.elements).some(f => {
    if (!f.name) return false;
    if (f.tagName === 'SELECT') {
      const initial = (Array.from(f.options).find(o => o.defaultSelected) || f.options[0])?.value;
      return f.value !== initial;
    }
    return 'defaultValue' in f && f.value !== f.defaultValue;
  });
}
