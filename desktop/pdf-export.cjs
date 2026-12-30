const path = require('node:path');
const { atomicWrite } = require('./persistence.cjs');
async function exportPdf(data, name, openAfter, { dialog, shell, win, exportDestinations }) {
  if (!(data instanceof ArrayBuffer) || data.byteLength > 128 * 1024 * 1024) throw new Error('PDF exceeds the 128 MB export limit.');
  const bytes = Buffer.from(data);
  if (bytes.subarray(0,5).toString() !== '%PDF-') throw new Error('Invalid PDF document.');
  const baseName = typeof name === 'string' ? name.replace(/\\/g, '/').split('/').pop() : '';
  const cleanName = baseName.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '').replace(/^\.+/, '').trim().slice(0, 120);
  const safeName = cleanName ? (cleanName.toLowerCase().endsWith('.pdf') ? cleanName : cleanName + '.pdf') : 'Storyboard.pdf';
  const filters = [{ name: 'Storyboard PDF', extensions: ['pdf'] }];
  let result = await dialog.showSaveDialog(win, { defaultPath: exportDestinations?await exportDestinations.suggest(safeName):safeName, filters });
  if (result.canceled) return null;
  const validPath = value => typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value && !value.endsWith(path.sep);
  if (!validPath(result.filePath)) throw new Error('Invalid PDF destination.');
  // Retain automatic suffix suggestion, but confirm the actual final path before writing.
  if (path.extname(result.filePath).toLowerCase() !== '.pdf') {
    result = await dialog.showSaveDialog(win, { title: 'Confirm PDF destination', defaultPath: result.filePath + '.pdf', filters });
    if (result.canceled) return null;
  }
  const destination = result.filePath;
  if (!validPath(destination) || path.extname(destination).toLowerCase() !== '.pdf') throw new Error('Choose a destination with the .pdf extension.');
  await atomicWrite(destination, bytes);
  await exportDestinations?.remember(destination);
  if (openAfter === true) { const error = await shell.openPath(destination); if (error) throw new Error('PDF saved, but could not be opened: ' + error); }
  return { name: path.basename(destination) };
}
module.exports = { exportPdf };
