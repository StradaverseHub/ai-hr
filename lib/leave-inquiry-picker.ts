import {InquiryQueryError,type InquiryParams} from './leave-inquiry-query';
import {EMPLOYEE_CHOICE_PAGE_SIZE,EMPLOYEE_CHOICE_MAX_PAGE_SIZE,EMPLOYEE_CHOICE_SORTS,type EmployeeChoiceInput,type EmployeeChoiceFilters,type EmployeeChoiceSort} from './employee-choice';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The Leave picker retains the existing JS lower/includes matcher, independent of ICU ordering. */
export function matchesLeaveInquiryPicker(row:{name:string;employeeCode:string|null},query:string){
 const q=query.trim().toLowerCase();return !q||row.name.toLowerCase().includes(q)||(row.employeeCode??'').toLowerCase().includes(q);
}
export function normalizeLeaveInquiryPicker(input:EmployeeChoiceInput){
 // 73772a36 — positionId, gradeId and sort are the Leave Management workspace's opt-in narrowers and order; `extended`
 // asks for their choices. Each is validated like the original five and echoes in `filters` only when set, so every
 // existing consumer's normalized filters are unchanged.
 const value={...input},strings=['query','companyId','businessUnitId','departmentId','status','selectedId','labelMode','positionId','gradeId','sort'],numbers=['offset','limit'],booleans=['extended'];
 if(Object.keys(value).some(key=>!strings.includes(key)&&!numbers.includes(key)&&!booleans.includes(key))
  ||strings.some(key=>key in value&&value[key as keyof EmployeeChoiceInput]!==undefined&&typeof value[key as keyof EmployeeChoiceInput]!=='string')
  ||numbers.some(key=>key in value&&value[key as keyof EmployeeChoiceInput]!==undefined&&typeof value[key as keyof EmployeeChoiceInput]!=='number')
  ||booleans.some(key=>key in value&&value[key as keyof EmployeeChoiceInput]!==undefined&&typeof value[key as keyof EmployeeChoiceInput]!=='boolean'))throw new InquiryQueryError('Invalid employee filter');
 const filters:EmployeeChoiceFilters={query:value.query??'',companyId:value.companyId??'',businessUnitId:value.businessUnitId??'',departmentId:value.departmentId??'',status:value.status??''};
 if(value.positionId)filters.positionId=value.positionId;
 if(value.gradeId)filters.gradeId=value.gradeId;
 if(value.sort)filters.sort=value.sort;
 if(['companyId','businessUnitId','departmentId','positionId','gradeId'].some(key=>filters[key as keyof EmployeeChoiceFilters]&&!uuid.test(filters[key as keyof EmployeeChoiceFilters]!))
  ||value.selectedId&&!uuid.test(value.selectedId)||!['','active','ended'].includes(filters.status)||value.labelMode!==undefined&&value.labelMode!=='names'
  ||filters.sort!==undefined&&!(EMPLOYEE_CHOICE_SORTS as readonly string[]).includes(filters.sort))throw new InquiryQueryError('Invalid employee filter');
 const offset=value.offset??0,limit=value.limit??EMPLOYEE_CHOICE_PAGE_SIZE;
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>EMPLOYEE_CHOICE_MAX_PAGE_SIZE||!Number.isSafeInteger(offset+limit))throw new InquiryQueryError('Invalid employee page');
 return {filters,offset,limit,selectedId:value.selectedId,extended:value.extended===true};
}
/** Existing URL picker context is navigation state, never a financial filter or authority.
 *  73772a36 — `extended` (Leave Management only) also reads the Position, Job Grade and Sort keys; without it the
 *  input is exactly what every existing screen has always built. */
export function leaveInquiryPickerInput(params:InquiryParams,selectedId?:string,opts:{extended?:boolean}={}):EmployeeChoiceInput{
 const one=(key:string)=>{const value=params[key];if(Array.isArray(value))throw new InquiryQueryError('Invalid employee filter');return value;};
 const base:EmployeeChoiceInput={query:one('pickerQ'),companyId:one('pickerCompany'),businessUnitId:one('pickerBusinessUnit'),departmentId:one('pickerDepartment'),status:one('pickerStatus') as EmployeeChoiceInput['status'],selectedId};
 if(!opts.extended)return base;
 const positionId=one('pickerPosition'),gradeId=one('pickerGrade'),sort=one('pickerSort');
 return {...base,extended:true,...(positionId?{positionId}:{}),...(gradeId?{gradeId}:{}),sort:(sort||LEAVE_MANAGEMENT_DEFAULT_SORT) as EmployeeChoiceSort};
}
/** 73772a36 — the Leave Management list opens in Name A–Z order. */
export const LEAVE_MANAGEMENT_DEFAULT_SORT:EmployeeChoiceSort='name_asc';
/** 73772a36 — the workspace's extra URL picker keys, beside INQUIRY_PICKER_KEYS. */
export const LEAVE_MANAGEMENT_PICKER_KEYS=['pickerPosition','pickerGrade','pickerSort'] as const;
