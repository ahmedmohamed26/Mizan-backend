import { NutrientDto } from './products.dto';

type RecordValue=Record<string,unknown>;
const record=(value:unknown):RecordValue=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{};
const isPer100=(set:RecordValue)=>set.preparation==='as_sold'&&['100g','100ml'].includes(String(set.per));
const exact=(item:RecordValue,source?:unknown)=>
  !['estimate','estimated'].includes(String(item.source??source))&&
  (item.modifier==null||item.modifier===''||item.modifier==='=');

export function sourceNutrition(product:RecordValue) {
  const nutrition=record(product.nutrition),aggregate=record(nutrition.aggregated_set);
  const inputs=Array.isArray(nutrition.input_sets)?nutrition.input_sets.map(record):[];
  const per100=inputs.filter(isPer100);
  // A single explicit as-sold input is usable when the aggregate is absent.
  // Never select arbitrarily between conflicting/multiple sets.
  const set=isPer100(aggregate)?aggregate:per100.length===1?per100[0]!:{};
  const basis=isPer100(set)?String(set.per):'unknown';
  const facts=record(set.nutrients),legacy=record(product.nutriments);
  const portion=inputs.find(s=>s.preparation==='as_sold'&&s.per==='serving');
  const servingFacts=record(portion?.nutrients);
  const servingSize=typeof portion?.per_quantity==='number'&&portion.per_quantity>0&&portion.per_quantity<=10000&&
    ['g','ml'].includes(String(portion.per_unit))?String(portion.per_quantity)+' '+String(portion.per_unit):
    typeof product.serving_size==='string'&&product.serving_size.trim()?product.serving_size.trim().slice(0,200):null;
  const nutrients:NutrientDto[]=[],servingNutrients:NutrientDto[]=[];
  function read(container:RecordValue,key:string,source:unknown,legacyKey:string,max:number):number|null {
    const item=record(container[key]);
    let amount:unknown;
    if(Object.keys(item).length){
      if(!exact(item,source)||typeof item.value!=='number') return null;
      const factor=key==='energy-kcal'?(item.unit==='kcal'?1:null):
        item.unit==='g'?1:item.unit==='mg'?0.001:['µg','ug','μg'].includes(String(item.unit))?0.000001:null;
      if(factor===null) return null;
      amount=item.value*factor;
    }else{
      // OFF legacy _100g/_serving values are already canonical g/kcal.
      if(legacy[key+'_modifier'] && legacy[key+'_modifier']!=='=') return null;
      amount=legacy[legacyKey];
    }
    return typeof amount==='number'&&Number.isFinite(amount)&&amount>=0&&amount<=max?
      Number(amount.toPrecision(12)):null;
  }
  for(const key of ['energy-kcal','fat','saturated-fat','carbohydrates','sugars','fiber','proteins','salt','sodium']){
    const unit=key==='energy-kcal'?'kcal':'g';
    const value=read(facts,key,set.source,key+'_100g',unit==='g'?100:1000);
    if(value!==null) nutrients.push({key,value,unit});
    const serving=read(servingFacts,key,portion?.source,key+'_serving',10000);
    if(servingSize&&serving!==null) servingNutrients.push({key,value:serving,unit});
  }
  return {nutritionBasis:basis,servingSize,servingNutrients,nutrients};
}
export function structuredIngredients(value:unknown):string|null {
  let count=0;
  function list(items:unknown,depth:number):string|null {
    if(!Array.isArray(items)||!items.length||depth>3) return null;
    const lines:string[]=[];
    for(const raw of items){
      if(++count>100) return null;
      const item=record(raw);
      if(typeof item.text!=='string'||!item.text.trim()||item.text.length>500) return null;
      let text=item.text.trim();
      if(Array.isArray(item.ingredients)&&item.ingredients.length){
        const nested=list(item.ingredients,depth+1);if(nested===null) return null;
        text+=' ('+nested+')';
      }
      lines.push(text);
    }
    return lines.join(', ');
  }
  const text=list(value,0);
  return text&&text.length<=8000?text:null;
}
