/** Common Arabic grocery words. The public product index has no Arabic text analysis. */
const terms: Record<string, string> = {
  'زبدة الفول السوداني': 'peanut butter', 'فول سوداني': 'peanut', 'زيت زيتون': 'olive oil', 'شوكولاتة': 'chocolate', 'شوكولاته': 'chocolate',
  'شيكولاتة': 'chocolate', 'حليب': 'milk', 'لبن': 'milk', 'زبادي': 'yogurt', 'جبن': 'cheese', 'جبنة': 'cheese', 'زبدة': 'butter', 'قشطة': 'cream',
  'خبز': 'bread', 'عيش': 'bread', 'توست': 'toast', 'مكرونة': 'pasta', 'معكرونة': 'pasta', 'أرز': 'rice', 'ارز': 'rice', 'رز': 'rice',
  'شوفان': 'oats', 'حبوب': 'cereal', 'جرانولا': 'granola', 'بسكويت': 'biscuit', 'بسكوت': 'biscuit', 'كيك': 'cake', 'شيبسي': 'chips', 'بطاطس': 'potato',
  'عصير': 'juice', 'مياه': 'water', 'ماء': 'water', 'قهوة': 'coffee', 'شاي': 'tea', 'عسل': 'honey', 'مربى': 'jam', 'سكر': 'sugar', 'ملح': 'salt',
  'زيت': 'oil', 'زيتون': 'olive', 'تونة': 'tuna', 'سمك': 'fish', 'دجاج': 'chicken', 'فراخ': 'chicken', 'لحم': 'beef', 'بيض': 'egg', 'فول': 'fava beans',
  'عدس': 'lentils', 'حمص': 'chickpeas', 'فاصوليا': 'beans', 'طحينة': 'tahini', 'طحينه': 'tahini', 'حلاوة': 'halva', 'صلصة': 'sauce', 'طماطم': 'tomato', 'كاتشب': 'ketchup',
  'مايونيز': 'mayonnaise', 'مكسرات': 'nuts', 'لوز': 'almond', 'تمر': 'dates', 'بلح': 'dates', 'تفاح': 'apple', 'برتقال': 'orange', 'مانجو': 'mango',
  'فراولة': 'strawberry', 'موز': 'banana', 'فانيليا': 'vanilla', 'آيس كريم': 'ice cream', 'ايس كريم': 'ice cream', 'دقيق': 'flour', 'قمح': 'wheat', 'مجمدة': 'frozen',
};
const phrases = Object.keys(terms).filter(term => term.includes(' '));
/** English search terms, or null when an Arabic word is not covered. */
export function englishTerms(value: string): string | null {
  let rest = value;
  for (const phrase of phrases) rest = rest.replaceAll(phrase, terms[phrase]!);
  const words = rest.split(' ').filter(Boolean).map(word => {
    if (!/\p{Script=Arabic}/u.test(word)) return word;
    return terms[word] ?? terms[word.replace(/^ال/, '')] ?? null;
  });
  return words.includes(null) ? null : words.join(' ');
}
