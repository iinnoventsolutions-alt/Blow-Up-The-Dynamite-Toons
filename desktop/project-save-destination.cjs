const path = require('node:path');
async function selectProjectSaveDestination(dialog, win, options) {
  const validPath = value => typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value && !value.endsWith(path.sep);
  let result = await dialog.showSaveDialog(win, options);
  if (result.canceled) return null;
  if (!validPath(result.filePath)) throw new Error('Invalid project destination.');
  if (path.extname(result.filePath).toLowerCase() !== '.issb') {
    result = await dialog.showSaveDialog(win, {...options,title:'Confirm project destination',defaultPath:result.filePath+'.issb'});
    if (result.canceled) return null;
  }
  if (!validPath(result.filePath) || path.extname(result.filePath).toLowerCase() !== '.issb') throw new Error('Choose a destination with the .issb extension.');
  return result.filePath;
}
module.exports={selectProjectSaveDestination};
