export type FiledAsset = { id:string; status:string; role:string; destinations:string[] };
export const mediaPathKey = (path:string) => path.replace(/\\/g,'/').toLowerCase();

export function filedAssetForMove(files:FiledAsset[], path:string) {
  const key = mediaPathKey(path);
  const matches = files.filter(file => file.destinations.some(dest => mediaPathKey(dest) === key));
  if (!matches.length) throw new Error('Pepper has no filing record for this file.');
  if (matches.length !== 1 || matches[0].destinations.length !== 1)
    throw new Error('This file is shared. It cannot be moved for just this client.');
  if (matches[0].status !== 'Filed') throw new Error('Finish organising this file before moving it.');
  return matches[0];
}
