import { BranchScope } from '../commercial/product';
import { sl } from '../core/runtime';
import { DB } from '../persistence/browser-store';
import { AccessControl } from '../security/access-control';
import type { ReportCell, ReportFilters, ReportResult } from './professional-data';

export const travelRegisters = {
  travelers: 'كشف المعتمرين والحجاج',
  bookings: 'كشف الحجوزات',
  visaStatus: 'كشف التأشيرات والموفا',
  passportExpiry: 'انتهاء صلاحية الجوازات',
  programOccupancy: 'إشغال البرامج',
  flightManifest: 'كشف مسافري الطيران',
  roomingRegister: 'كشف توزيع الغرف',
  arrivals: 'الوصول والمغادرة',
  busRegister: 'كشف توزيع الحافلات',
};

const blank = 'غير متوفر';

export function travelRegister(type: keyof typeof travelRegisters, { from, to, programId }: ReportFilters): ReportResult {
  const permissions = {
    travelers:'umrah-travelers', bookings:'umrah-bookings', visaStatus:'umrah-visas', passportExpiry:'umrah-travelers',
    programOccupancy:'umrah-programs', flightManifest:'umrah-flights', roomingRegister:'umrah-hotels',
    arrivals:'umrah-programs', busRegister:'umrah-transport',
  };
  AccessControl.require(permissions[type], 'view');
  const branch = BranchScope.currentId();
  const scoped = (record: { branchId?: string }) => !branch || !record.branchId || record.branchId === branch;
  const program = (record: { programId?: string }) => !programId || record.programId === programId;
  const range = (date: string) => Boolean(date) && (!from || date >= from) && date <= to;
  const programs = new Map(DB.data.umrahPrograms.filter(scoped).map(row => [row.id,row]));
  const bookings = DB.data.umrahBookings.filter(row => scoped(row) && program(row));
  const byBooking = new Map(bookings.map(row => [row.id,row]));
  const people = DB.data.umrahTravelers.filter(row => scoped(row) && program(row) && row.active !== false);
  const byTraveler = new Map(people.map(row => [row.id,row]));
  const segments = DB.data.umrahProgramSegments.filter(row => scoped(row) && program(row) && row.active !== false);
  const bySegment = new Map(segments.map(row => [row.id,row]));
  const batches = new Map(DB.data.umrahVisaBatches.filter(scoped).map(row => [row.id,row]));
  const programName = (id: string) => programs.get(id)?.name || blank;
  function table(headers: string[], rows: ReportCell[][], count = 'عدد السجلات'): ReportResult {
    return {title:travelRegisters[type],summary:{title:'الملخص',headers:[count],rows:[[rows.length]]},
      detail:{title:travelRegisters[type],headers,rows}};
  }
  switch (type) {
    case 'bookings':
      return table(['الحجز','التاريخ','البرنامج','العميل','الأفراد','الحالة'],bookings.filter(row => range(row.date)).map(row =>
        [row.no,row.date,programName(row.programId),row.customerSnapshot?.name || blank,row.persons || 0,sl(row.status)]));
    case 'programOccupancy': {
      const excluded = ['inquiry','quotation','waitlist','expired','cancelled','refunded','noShow'];
      return table(['البرنامج','السفر','السعة','محجوز','متاح','الإشغال %'],[...programs.values()].filter(row =>
        (!programId || row.id === programId) && range(row.departureDate)).map(row => {
        const used = bookings.filter(booking => booking.programId === row.id && !excluded.includes(booking.status))
          .reduce((sum, booking) => sum + Number(booking.persons || 0),0);
        const capacity = Number(row.capacity || 0);
        return [row.name,row.departureDate,capacity,used,Math.max(0,capacity-used),capacity ? used/capacity*100 : '—'];
      }), 'عدد البرامج');
    }
    case 'travelers':
      return table(['الاسم','الجواز','الحجز','البرنامج','الجنسية','حالة التأشيرة'], people
        .filter(row => range(programs.get(row.programId)?.departureDate || String(row.createdAt || '').slice(0,10)))
        .map(row => [row.nameAr || blank,row.passportNo || blank,byBooking.get(row.bookingId)?.no || blank,
          programName(row.programId),row.nationality || blank,sl(row.visaStatus)]), 'عدد المسافرين');
    case 'passportExpiry':
      return table(['الاسم','الجواز','انتهاء الصلاحية','البرنامج'],people.filter(row => range(row.passportExpiry))
        .sort((a,b) => a.passportExpiry.localeCompare(b.passportExpiry))
        .map(row => [row.nameAr || blank,row.passportNo || blank,row.passportExpiry,programName(row.programId)]));
    case 'visaStatus':
      return table(['الاسم','الجواز','المجموعة','رقم التأشيرة','الموفا','تاريخ الإصدار','الحالة'],DB.data.umrahVisaItems
        .filter(row => scoped(row) && program(row) && row.active !== false && batches.has(row.batchId)
          && range(row.issuedAt || batches.get(row.batchId)?.submittedAt || String(row.createdAt || '').slice(0,10)))
        .map(row => {
          const traveler = byTraveler.get(row.travelerId);
          return [traveler?.nameAr || blank,traveler?.passportNo || blank,batches.get(row.batchId)?.no || blank,
            row.visaNo || blank,row.mofaNo || blank,row.issuedAt || blank,sl(row.status)];
        }));
    case 'flightManifest':
      return table(['الاسم','الجواز','البرنامج','الرحلة','التاريخ','PNR','التذكرة','الحالة'],DB.data.umrahTickets
        .filter(row => scoped(row) && program(row) && row.active !== false && range(bySegment.get(row.segmentId)?.start))
        .map(row => {
          const traveler = byTraveler.get(row.travelerId);
          const flight = bySegment.get(row.segmentId);
          return [traveler?.nameAr || blank,traveler?.passportNo || blank,programName(row.programId),flight?.title || blank,
            flight?.start || blank,row.pnr || blank,row.ticketNo || blank,sl(row.status)];
        }));
    case 'roomingRegister':
      return table(['البرنامج','الفندق','الوصول','المغادرة','المسافر','الغرفة'],people.flatMap(row =>
        Object.entries(row.roomAssignments || {}).flatMap(([id, assigned]) => {
          const segment = bySegment.get(id);
          return segment?.type === 'hotel' && range(segment.start) ? [[programName(row.programId),segment.title,
            segment.start,segment.end || blank,row.nameAr || blank,
            typeof assigned === 'object' ? (assigned as {roomNo?:string;roomType?:string})?.roomNo || (assigned as {roomType?:string})?.roomType || blank : String(assigned || blank)]] : [];
        })));
    case 'arrivals':
      return table(['البرنامج','الخدمة','المسار','المغادرة','الوصول'],segments
        .filter(row => ['flight','transport'].includes(row.type) && range(row.start))
        .map(row => [programName(row.programId),row.title,row.route || blank,row.start,row.end || blank]));
    case 'busRegister':
      return table(['البرنامج','المسار','التاريخ','الحافلة','المسافر'],DB.data.umrahBusRuns
        .filter(row => scoped(row) && program(row) && range(row.date))
        .flatMap(row => (row.travelerIds?.length ? row.travelerIds : ['']).map((id: string) =>
          [programName(row.programId),row.route || blank,row.date,row.vehicleNo || blank,byTraveler.get(id)?.nameAr || blank])));
  }
}
