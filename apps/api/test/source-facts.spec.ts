import { sourceNutrition, structuredIngredients } from '../src/modules/products/source-facts';
describe('recorded source normalization',()=>{
  it('uses a unique explicit as-sold input when aggregation is absent',()=>{
    const result=sourceNutrition({nutrition:{input_sets:[{
      preparation:'as_sold',per:'100ml',source:'packaging',nutrients:{
        sodium:{value:150,unit:'mg',modifier:'='},proteins:{value:3,unit:'g'},
      },
    }]}});
    expect(result).toMatchObject({nutritionBasis:'100ml',nutrients:[
      {key:'proteins',value:3,unit:'g'},{key:'sodium',value:0.15,unit:'g'},
    ]});
  });
  it('does not pick between conflicting input sets or use prepared/estimated facts',()=>{
    expect(sourceNutrition({nutrition:{input_sets:[
      {preparation:'as_sold',per:'100g',nutrients:{fat:{value:3,unit:'g'}}},
      {preparation:'as_sold',per:'100ml',nutrients:{fat:{value:8,unit:'g'}}},
    ]}})).toMatchObject({nutritionBasis:'unknown',nutrients:[]});
    expect(sourceNutrition({nutrition:{input_sets:[{
      preparation:'prepared',per:'100g',nutrients:{fat:{value:3,unit:'g'}},
    }]}})).toMatchObject({nutritionBasis:'unknown',nutrients:[]});
    expect(sourceNutrition({nutrition:{aggregated_set:{
      preparation:'as_sold',per:'100g',nutrients:{fat:{value:3,unit:'g',source:'estimate'}},
    }},nutriments:{fat_100g:3}}).nutrients).toEqual([]);
  });
  it('keeps inequalities, approximations and non-numeric values out of exact facts',()=>{
    const nutrients=sourceNutrition({nutrition:{aggregated_set:{preparation:'as_sold',per:'100g',
      nutrients:{fat:{value:3,unit:'g',modifier:'<'},sugars:{value:2,unit:'g',modifier:'~'},
        proteins:{value:'5',unit:'g'},salt:{value:30,unit:'mg'}}}}}).nutrients;
    expect(nutrients).toEqual([{key:'salt',value:0.03,unit:'g'}]);
  });
  it('does not create zero for absent values or infer a legacy basis',()=>{
    expect(sourceNutrition({nutriments:{fat_100g:0,proteins_100g:-1}})).toMatchObject({
      nutritionBasis:'unknown',nutrients:[{key:'fat',value:0,unit:'g'}],
    });
  });
  it('keeps per-serving facts separate and uses the explicit serving input quantity',()=>{
    expect(sourceNutrition({serving_size:'old size',nutrition:{input_sets:[
      {preparation:'as_sold',per:'serving',per_quantity:30,per_unit:'g',source:'packaging',
        nutrients:{sodium:{value:40,unit:'mg'}}},
    ]}})).toMatchObject({nutritionBasis:'unknown',nutrients:[],servingSize:'30 g',
      servingNutrients:[{key:'sodium',value:0.04,unit:'g'}]});
  });
  it('uses actual complete structured ingredient text, preserving grouped components',()=>{
    expect(structuredIngredients([{text:'Oats'},{text:'Chocolate',ingredients:[{text:'Cocoa'},{text:'Sugar'}]}]))
      .toBe('Oats, Chocolate (Cocoa, Sugar)');
    expect(structuredIngredients([{text:'Oats'},{id:'en:unknown'}])).toBeNull();
    expect(structuredIngredients([{text:'Milk',percent_estimate:100}])).toBe('Milk');
    expect(structuredIngredients(Array.from({length:101},()=>({text:'Item'})))).toBeNull();
  });
});
