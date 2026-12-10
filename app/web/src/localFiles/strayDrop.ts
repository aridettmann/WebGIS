// A file dropped on the window where nothing takes it: the browser would open it in place of the app (a page of text, or
// a download). Nothing is opened; a message says where files are added. Boxes that do take files (the Landowners map and
// drop boxes) call preventDefault first and are left alone.
import { actions } from '../state/store';

export const DROP_WORDS = 'To add a file from this computer, use "Files from this computer" at the bottom of the layers list.';

const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

export function stopStrayDrops(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  const over = (e: DragEvent): void => {
    if (e.defaultPrevented || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
  };
  const drop = (e: DragEvent): void => {
    if (e.defaultPrevented || !hasFiles(e)) return;
    e.preventDefault();
    actions.setNotice(DROP_WORDS);
  };
  target.addEventListener('dragover', over);
  target.addEventListener('drop', drop);
  return () => {
    target.removeEventListener('dragover', over);
    target.removeEventListener('drop', drop);
  };
}
