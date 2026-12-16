export type ComputerNameMap=Record<string,string>;
export function computerDisplayName(names:ComputerNameMap,machine:string|undefined):string|undefined{
  if(!machine)return undefined;
  const key=Object.keys(names).find(key=>key.toLowerCase()===machine.toLowerCase());
  return key&&names[key].trim()?names[key].trim():machine;
}
