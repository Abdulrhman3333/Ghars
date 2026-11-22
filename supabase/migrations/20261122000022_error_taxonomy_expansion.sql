alter table public.error_subtypes
  add column if not exists is_quick boolean not null default false;

insert into public.error_types (code, name_ar, color_hex, sort) values
  ('madd_errors', 'أخطاء المدود', '#2563eb', 10),
  ('ghunnah_errors', 'أخطاء الغنة', '#0d9488', 11),
  ('makhraj_errors', 'أخطاء المخارج والصفات', '#7c3aed', 12),
  ('rulings_errors', 'أخطاء الأحكام', '#dc2626', 13),
  ('harakat_errors', 'أخطاء الحركات والتشكيل', '#ea580c', 14),
  ('waqf_errors', 'أخطاء الوقف والابتداء', '#be123c', 15),
  ('general_errors', 'أخطاء عامة', '#475569', 16)
on conflict (code) do update
  set name_ar = excluded.name_ar,
      color_hex = excluded.color_hex,
      sort = excluded.sort;

insert into public.error_subtypes (error_type_id, code, name_ar, sort)
select t.id, s.code, s.name_ar, s.sort
from public.error_types t
join (values
  ('madd_errors',
    'madd_naaqis','مد ناقص',1,false),
  ('madd_errors',
    'madd_zaaid','مد زائد',2,false),
  ('madd_errors',
    'qasar_muttasil','قصر المد المتصل',3,false),
  ('madd_errors',
    'qasar_munfasil','قصر المد المنفصل',4,false),
  ('madd_errors',
    'tasswiyah_madd','عدم التسوية بين المدود المتماثلة في المقدار',5,false),
  ('madd_errors',
    'lin_waqf','ترك مد اللين عند الوقف',6,false),
  ('madd_errors',
    'movement_to_madd','إشباع الحركة القصيرة حتى تصير مدًا',7,false),
  ('ghunnah_errors',
    'ghunnah_naaqisa','غنة ناقصة',1,true),
  ('ghunnah_errors',
    'ghunnah_zaida','غنة زائدة',2,false),
  ('ghunnah_errors',
    'madd_without_ghunnah','تصفية المد من الغنة',3,false),
  ('ghunnah_errors',
    'leave_noon_meem_mushaddad','ترك الغنة في النون والميم المشددتين',4,false),
  ('ghunnah_errors',
    'ikhfaa_shafawi','إظهار الإخفاء الشفوي',5,false),
  ('makhraj_errors',
    'incorrect_pronunciation','نطق خاطئ',1,true),
  ('makhraj_errors',
    'letter_substitution','إبدال حرف بآخر',2,false),
  ('makhraj_errors',
    'tafkhim_murraqaq','تفخيم المرقق',3,false),
  ('makhraj_errors',
    'tarqiq_mufakhham','ترقيق المفخم',4,false),
  ('makhraj_errors',
    'leave_istiila_itbaaq','ترك صفة الاستعلاء أو الإطباق',5,false),
  ('makhraj_errors',
    'qalqalah_leave_weak','ترك القلقلة أو تضعيفها',6,false),
  ('makhraj_errors',
    'lam_jalalah_wrong','تفخيم لام لفظ الجلالة في موضع الترقيق، أو العكس',7,false),
  ('makhraj_errors',
    'hamzah_tahqiq_wrong','تحقيق الهمزة أو تسهيلها في غير موضعه',8,false),
  ('makhraj_errors',
    'jihhara_hams_wrong','التضييق أو الهمس في الحروف المجهورة، أو العكس',9,false),
  ('rulings_errors',
    'leave_halaqiyah','عدم إظهار الحروف الحلقية',1,false),
  ('rulings_errors',
    'idghaam_izhaar_wrong','إدغام في موضع الإظهار، أو إظهار في موضع الإدغام',2,false),
  ('rulings_errors',
    'leave_iqlaab','ترك الإقلاب',3,false),
  ('rulings_errors',
    'mutajaanis_mutaqaarib_wrong','إدغام المتجانسين أو المتقاربين في غير موضعه',4,false),
  ('rulings_errors',
    'leave_sakt','عدم تحقيق السكت في مواضعه',5,false),
  ('harakat_errors',
    'vowel_form','تشكيل: خطأ في الفتحة أو الضمة أو الكسرة',1,true),
  ('harakat_errors',
    'last_word_vowel','تغيير الحركة في آخر الكلمة',2,false),
  ('harakat_errors',
    'shaddah_leave_or_add','ترك الشدة أو إضافتها في غير موضعها',3,false),
  ('harakat_errors',
    'sukun_wrong','ترك السكون أو تحريك الساكن',4,false),
  ('waqf_errors',
    'bad_stop','وقف قبيح يغيّر المعنى',1,true),
  ('waqf_errors',
    'bad_start','الابتداء بما لا يصح الابتداء به',2,false),
  ('waqf_errors',
    'stop_method_wrong','عدم إتمام الوقف بالسكون أو الروم والإشمام',3,false),
  ('waqf_errors',
    'breath_in_word','قطع النفس في وسط الكلمة',4,false),
  ('general_errors',
    'unclear_repeat','غير واضح، الرجاء إعادة تلاوتها',1,false),
  ('general_errors',
    'hadr_excessive','إسراع يُخلّ بالأحكام',2,false),
  ('general_errors',
    'tamtit_lahin','تمطيط أو تلحين يخرج عن الأداء المعتبر',3,false),
  ('general_errors',
    'repeat_word_or_letter','تكرار الكلمة أو الحرف',4,false),
  ('general_errors',
    'memory_forget_substitute','نسيان آية أو تبديل كلمة بأخرى',5,false),
  ('general_errors',
    'word_ayah_order','تغيير ترتيب الكلمات أو الآيات',6,false)
) as s(type_code, code, name_ar, sort, is_quick)
  on t.code = s.type_code
on conflict (error_type_id, code) do update
  set name_ar = excluded.name_ar,
      sort = excluded.sort;

update public.error_subtypes es
set is_quick = true
where es.code in (
  'madd_naaqis',
  'ghunnah_naaqisa',
  'incorrect_pronunciation',
  'vowel_form',
  'bad_stop'
);
