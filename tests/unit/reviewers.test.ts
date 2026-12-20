import {expect,it} from 'vitest';
import {previewRecipients,reviewerCodes} from '@/lib/mushaf/reviewers';

it('merges codes with saved contacts and accepts mixed separators',()=>{
  expect(reviewerCodes(['123456'],'١٢٣٤٥٦، ۲۳۴۵۶۷;345678؛456789, 567890\n678901')).toEqual(
    ['123456','234567','345678','456789','567890','678901']);
});
it('uses account identity and flags unavailable codes',()=>{
  expect(previewRecipients(['001234','333333','999999','x'],[
    {person:'a',code:'001234'},{person:'a',code:'333333'},
  ])).toEqual({invalid:['999999','x'],valid:['333333']});
});
