import type {ProductFactsDto} from './products.dto';

const present=(value:unknown):string=>{
  if(value===null||value===undefined) return '';
  if(!Array.isArray(value)) return String(value).slice(0,500);
  return value.map(item=>typeof item==='object'&&item!==null
    ? `${(item as {key:string}).key} ${(item as {value:number}).value} ${(item as {unit:string}).unit}`:String(item)
  ).sort().join(', ').slice(0,500);
};
/** Only label facts a shopper can verify; source bookkeeping is not an update. */
export function changedFacts(before:ProductFactsDto,after:ProductFactsDto) {
  const fields=['name','brand','quantity','ingredients','allergens','traces','nutrients'] as const;
  return fields.map(field=>({field:field as string,before:present(before[field]),after:present(after[field])}))
    .filter(change=>change.before!==change.after);
}
