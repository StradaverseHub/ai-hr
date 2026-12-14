/** ADR-0169, addendum of 14 December 2026 (AI-native S6a) — names in the person's own words never reach a model.
 *
 * The identifier screen (./reply-checks.ts) removes numbers; it leaves "Aisyah is on medical leave, who covers her?"
 * as written. This step replaces each name in the typed question, the kept history and the task memory with a text
 * placeholder from the turn's own ledger (./disclosure.ts typedName), the same `{{T#}}` the semantic-model disclosure
 * uses, so ./restore.ts shows the name again to the person who typed it and to nobody else.
 *
 * WHAT IT READS: text only. It takes no session, makes no database read and never asks whether a person exists, so
 * the same words are replaced for every caller, whoever they may see, and a made-up name is replaced exactly like a
 * colleague's. Read budget: 0 statements, 0 transactions; one linear pass over at most the spec's maxChars.
 *
 * THE RULE (spec typedNames.rule; a change to it or to the word lists below raises that and the spec version).
 * A word is part of a name when one of these holds:
 *  1. a marker joins it: binti, bte, ibni always; a/l, a/p, s/o, d/o, bin, bt, anak when a neighbour looks like a name
 *     ("Muthu a/l Raman"), so "my A/L balance" (annual leave) and "anak saya" (my child) are left alone;
 *  2. it follows a title (Encik, Puan, Cik, Dr, Mr, Dato', Kak, Uncle and so on); the title itself stays;
 *  3. it is on the built-in list of common given and family names (NAMES), in any letter case;
 *  4. it is a capitalised word that is not an ordinary word (VOCAB): always inside a sentence; as the first word of a
 *     sentence only when it is used as a person (another name word, 's, a comma, "please", or a verb such as is, has,
 *     will, cuti follows).
 *     A word all in capitals counts as capitalised when it has five letters or more (a shorter one is read as an
 *     abbreviation), or when the whole message is in capitals;
 *  5. it is on both lists (May, Rose, Sunny, Will, Mark, Hari): only when written with a capital AND used as a person:
 *     next to another name word or after a title; or, for a word that is not a month, followed by 's or a person verb
 *     or after a word such as ask, for, with, is. A month needs more: "ask May", or "May is on leave", "Mei cuti". A
 *     number beside it ("15 May", "May 2026"), a pronoun after it ("Will I", "Mark my"), a capitalised ordinary word
 *     after it ("Hari Raya", "Long Service") or lower case never makes it a name;
 *  6. in lower case and on neither list, only in a person frame: "epul's", "ask epul", "is epul on leave".
 * Adjacent name words, their markers and initials make one name, as typed. Once a name is found anywhere in the turn,
 * every other occurrence of it (and of each listed or unlisted word of a longer name), in any letter case, is replaced
 * too: in the question, the history, the memory and in what a tool returns.
 *
 * KNOWN GAPS, stated rather than hidden (each pinned in test/harness-typed-names.test.ts): a name on neither list that
 * is typed in lower case, or in fewer than five capitals, outside a person frame; a name that is also an ordinary word
 * when typed in lower case or without a person cue; a name word that is an ordinary word and is not on NAMES at all
 * ("How" in "Tan Kok How"), which stays as typed while the rest of the name is replaced; names not written in Latin
 * letters. Each still meets the identifier screen and the semantic-model disclosure; none is claimed as covered.
 * OVER-REPLACEMENT, accepted: a capitalised word on neither list that is not a person (a company, an unusual leave
 * type) is replaced too. The reply restores it and a tool that returns it shows the same placeholder.
 *
 * It throws TypedNameFailure when it cannot vouch for its output; the runner then makes no model call. Pure. */
import {HARNESS_SPEC} from './spec';

const list=(text:string)=>new Set(text.trim().split(/\s+/));

/** Ordinary words: English, Malay, the product's own vocabulary, places, festivals and chat shorthand. A capitalised
 * word found here is not a name unless it is also on NAMES (rule 5). Lower case, one word each. */
const VOCAB=list(`
 a an the this that these those there here i me my mine myself we us our ours ourselves you your yours yourself he him his himself she her hers herself it its itself they them their theirs themselves
 who whom whose which what when where why how whoever whatever whenever wherever am is are was were be been being have has had having do does did doing done will would shall should can could may might must ought
 to of in on at by for with without within from into onto upon about above below under over between among through during before after since until till against across along around behind beside besides beyond near off out up down via per
 and or but nor so yet if then else than as because while whereas although though unless whether not no yes nope yeah yep ok okay alright sure please pls plz thanks thank thx thks tq tqvm tks ty sorry hello hi hey dear regards kindly noted
 morning afternoon evening night good bad very too also just only even still already again ever never always often sometimes usually maybe perhaps really quite rather almost enough more most less least much many few several some any all both each every either neither none other others another such same different own
 one two three four five six seven eight nine ten eleven twelve twenty thirty forty fifty sixty ninety hundred thousand million half double first second third fourth fifth last next previous current new old now today tomorrow yesterday tonight soon later early earlier late latest ago recently currently
 day days week weeks weekly month months monthly year years yearly annual annually daily hour hours hourly minute minutes min mins max time times date dates period periods weekend weekends weekday weekdays quarter quarterly
 january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun st nd rd th
 get gets got getting go goes going went gone come comes coming came make makes making made take takes taking took taken give gives giving gave given see sees seeing saw seen know knows knew known think thinks thought want wants wanted need needs needed use uses used using find finds found
 tell tells told ask asks asked asking say says saying said talk talks talked talking work works worked working seem seems seemed feel feels felt try tries tried trying leave leaves leaving left call calls called calling keep keeps kept let lets begin start starts started starting show shows showed shown showing hear heard run runs running ran move moved moving
 live believe hold held bring brought happen happens happened write wrote written provide provided sit stand lose lost pay pays paid paying meet met meeting meetings include includes included including continue set sets setting settings learn change changes changed changing lead understand watch follow following stop stopped put puts turn turns turned become becomes became
 create creates created creating speak read reads reading allow allows allowed add adds added adding spend spent open opens opened opening offer offers offered remember consider appear buy wait waiting send sends sent sending expect build stay fall cut reach remain suggest raise raised pass sell require required requires
 report reports reported reporting decide decided return returns returned explain explains explained hope carry carried break receive receives received agree agreed support cover covers covered covering choose chose chosen cause point listen place close closed closes closing involve increase increased reduce reduced
 apply applies applied applying application applications approve approves approved approving approval approvals approver approvers reject rejects rejected rejecting rejection cancel cancels cancelled canceled cancelling cancellation submit submits submitted submitting submission
 update updates updated updating edit edits edited delete deletes deleted remove removes removed check checks checked checking view views viewed viewing download downloads downloaded upload uploads uploaded import imports imported importing export exports exported print prints printed save saves saved saving
 confirm confirms confirmed confirming confirmation review reviews reviewed reviewing request requests requested requesting calculate calculates calculated calculating calculation calculations compute process processes processed processing generate generates generated assign assigns assigned assignment
 transfer transfers transferred resign resigns resigned resigning resignation terminate terminated termination hire hired hiring join joins joined joining onboard onboarding offboard offboarding clock clocks clocked clocking log logs logged login logout sign signs signed signing register registered registration
 verify verified verification notify notified notification notifications remind reminds reminded reminder reminders escalate escalated forward forwarded forfeit forfeited expire expires expired expiry extend extended extension deduct deducts deducted deduction deductions contribute contribution contributions
 claim claims claimed claiming reimburse reimbursed reimbursement earn earns earned accrue accrued accrual entitle entitled entitlement entitlements prorate prorated proration adjust adjusted adjustment adjustments correct corrected correction corrections fix fixed fixing help helps helped helping
 click clicks clicked select selected enter entered fill filled attach attached attachment attachments replace replaced replacement handle handled manage manages managed managing schedule scheduled plan plans planned planning book booked share shared count counts counted miss missed missing fail fails failed failing failure
 error errors wrong incorrect right issue issues problem problems bug mean means meant look looks looked looking like likes liked able unable advise advice assist clarify clarification query enquiry inquiry concern regarding refer reference appreciate
 back front top bottom well lot lots bit together anyway instead otherwise however therefore actually basically probably definitely exactly especially finally nearly simply suddenly directly properly correctly automatically manually online offline onsite inside outside somewhere anywhere everywhere nowhere once twice etc plus minus equal equals zero blank empty partial entire single multiple various
 shown hidden visible capable responsible interested related relevant similar fair unfair proper accurate exact rough approximate estimated actual final initial original
 balance balances medical sick hospitalisation hospitalization maternity paternity compassionate bereavement marriage unpaid emergency study exam public holiday holidays vacation rest overtime ot shift shifts roster rosters attendance absent absence lateness timesheet timesheets
 payroll payslip payslips salary salaries wage wages basic gross net allowance allowances bonus bonuses commission incentive increment tax taxes taxable relief rebate statutory epf kwsp socso perkeso eis sip pcb mtd hrdf hrdc hrd zakat ea form forms borang lhdn irb
 expense expenses receipt receipts mileage travel transport parking meal dental optical benefit benefits insurance policy policies handbook procedure procedures rule rules guideline guidelines company companies employer employers employee employees staff staffs worker workers colleague colleagues coworker
 team teams department departments dept division branch office offices hq headquarters manager managers mgr supervisor supervisors boss head director directors ceo cfo coo hod hr it admin administrator administrators officer executive assistant intern trainee contractor consultant candidate candidates applicant applicants
 vacancy job jobs position positions role roles title grade level probation permanent contract temporary part full retirement retire promotion promote demotion appraisal performance kpi goal goals rating training course courses certificate certificates letter letters document documents file files record records
 profile details detail information info data list lists page pages screen menu tab button link links module modules system app portal dashboard setup configuration option options field fields column row table chart calendar email emails phone number numbers address bank account accounts payment payments
 amount amounts total sum rate rates percent percentage figure figures value limit limits cap minimum maximum average status pending draft active inactive complete completed incomplete finished ready available unavailable valid invalid optional mandatory eligible eligibility ineligible effective end
 cutoff deadline due overdue cycle batch question questions answer answers reply message messages chat conversation feedback idea suggestion access permission permissions password security privacy personal private internal external official legal law laws act employment labour labor regulation compliance audit government ministry
 malaysia malaysian singapore indonesia thailand vietnam philippines china india japan korea australia kuala lumpur selangor johor bahru penang pulau pinang perak kedah kelantan terengganu pahang melaka malacca negeri sembilan sabah sarawak labuan putrajaya perlis klang petaling jaya ipoh kuching kota kinabalu cyberjaya subang bangsar ampang cheras puchong
 hari raya aidilfitri aidiladha puasa deepavali diwali thaipusam wesak christmas chinese lunar cny merdeka awal muharram maulidur nuzul quran agong birthday federal territory national easter gawai kaamatan ramadan eid
 people person persons someone somebody anyone anybody everyone everybody nobody nothing something anything everything thing things way ways case cases reason reasons result results example kind type types name names word words line lines side home house family father mother parent parents wife husband spouse child children son daughter baby brother sister friend friends
 mom mum mummy mama dad daddy papa grandma grandpa grandmother grandfather aunt nephew niece cousin fiance fiancee girlfriend boyfriend partner kid kids toddler newborn ibu ayah bapa emak abah nenek atuk suami isteri adik kakak saudara
 doctor clinic hospital appointment surgery medicine ill fever covid flu pregnant pregnancy wedding funeral death passed accident injury car traffic flight trip outstation overseas abroad local remote wfh site client clients customer customers vendor supplier project projects task tasks duty duties business
 money cash cost costs price fee fees ringgit rm myr sgd usd dollar sen cent big small large little long short high low great best better worse worst important urgent quick fast slow easy hard difficult simple clear certain possible impossible true false real main whole general specific special normal usual common free busy fine nice happy sad angry worried confused aware
 extra additional remaining remainder outstanding further laptop computer pc printer internet wifi network server website browser keyboard mouse mobile tablet device mail inbox room building lobby floor lunch dinner breakfast food drink coffee water toilet aircon light door key card badge uniform locker desk chair lift bus train taxi grab fuel petrol toll hotel ticket visa passport permit license licence invoice bill quotation budget finance
 noveri teras ai centre center guide guides tower control operations exceptions individual history loop loops automation rewards recruitment lifecycle organisation organization workforce whatsapp telegram google microsoft excel word pdf csv zoom outlook gmail android iphone ios
 sdn bhd berhad plc ltd inc enterprise holdings group maybank cimb rhb ambank bsn hsbc ocbc uob lah la leh lor meh kan eh oh hmm um uh haha hehe lol btw fyi asap bro sis guys ah wah alamak aiya aiyo nvm idk
 tmr tmrw ytd tdy nxt wk yr mth abt bcs bcoz coz cuz cos wat hw hv hav dont cant wont didnt doesnt isnt wasnt havent hasnt wouldnt couldnt shouldnt im ive ill youre theyre thats whats hows wheres
 management accounting marketing sales engineering production logistics purchasing procurement maintenance warehouse treasury quality service services design product products research development strategy corporate communications communication facilities facility factory store stores outlet outlets kitchen retail technical technology commercial regional
 senior junior chief principal associate specialist analyst engineer developer designer accountant clerk technician driver operator cashier coordinator secretary receptionist guard cleaner chef waiter nurse teacher lecturer
 directory overview summary section sections step steps note notes tip tips warning instruction instructions feature features filter filters search sort tick toggle switch enable enabled disable disabled pick tap press scroll navigate navigation sidebar header footer icon popup dialog window dropdown checkbox weather rain raining flood haze jam
 choice choices advisory memory withheld sensitive matter judgement judgment refuse refused prepare prepared safely safe aside refer referred item items award awards reward board immediate immediately
 unfortunately fortunately honestly meanwhile additionally furthermore moreover hopefully apparently obviously lastly firstly secondly thirdly previously sadly luckily greetings oops nevertheless nonetheless thus hence overall generally normally typically ideally technically personally frankly seriously literally essentially ultimately eventually initially originally similarly likewise accordingly consequently subsequently afterwards beforehand nowadays lately
 yup nah yea erm wow gosh aduh weh
 mark rose sunny joy grace faith dawn sue young man moon song grant chase
 saya aku kami kita awak anda kamu dia beliau mereka ini itu sini situ sana apa apakah siapa siapakah bila bilakah mana manakah kenapa mengapa bagaimana bagaimanakah macam mcm camne camna berapa berapakah adakah boleh bolehkah blh tak tidak bukan belum sudah dah telah akan sedang masih pernah lagi juga pun sahaja saja je hanya sangat amat terlalu lebih kurang paling
 semua setiap beberapa banyak sedikit ramai ada tiada takde xde ya okey baik tolong sila terima kasih maaf minta mohon nak mahu hendak perlu mesti harus patut dapat buat membuat ambil mengambil beri memberi bagi kasi hantar menghantar menerima lihat tengok semak menyemak periksa cari tahu tau faham kira mengira bayar membayar dibayar
 tuntut menuntut tuntutan lulus meluluskan diluluskan kelulusan tolak ditolak batal dibatalkan pembatalan memohon permohonan isi mengisi tukar menukar kemaskini kemas kini padam tambah menambah potong potongan caruman cukai gaji upah elaun kerja bekerja pekerja pekerjaan majikan syarikat jabatan bahagian pasukan pengurus penyelia ketua pegawai kakitangan staf rakan sekerja
 cuti bercuti tahunan sakit bersalin kecemasan tanpa ganti rehat umum kelepasan am baki layak kelayakan minggu bulan tahun tarikh masa waktu jam minit pagi petang malam semalam esok lusa kelmarin sekarang nanti tadi baru lama lewat lambat cepat segera hingga sampai dari daripada ke kepada pada di dalam luar atas bawah antara dengan untuk oleh kerana sebab jika kalau apabila supaya agar tetapi tapi atau dan serta maka jadi iaitu yang
 punya sendiri orang lain sama berbeza masuk keluar balik pergi datang tiba mula mulai tamat habis selesai siap tutup buka surat dokumen rekod laporan senarai maklumat butiran nombor akaun alamat telefon emel nama slip penyata kehadiran hadir syif jadual perbelanjaan resit perjalanan perubatan klinik doktor mc sijil insurans polisi dasar peraturan akta notis berhenti letak jawatan
 percubaan pengesahan tetap kontrak sementara latihan kursus prestasi penilaian soalan jawapan bantuan masalah isu salah betul bantu cara dulu lepas sebelum selepas semasa sepanjang hujung pertengahan akhir depan lalu wang duit jumlah kadar peratus had maksimum purata menunggu draf aktif sah wajib pilihan mei mac julai ogos disember
 selamat tahniah salam kahwin perkahwinan belajar paterniti gantian pokok makan rumah bulanan harian mingguan perbatuan kebangsaan cina keputeraan pertuan israk mikraj korban krismas natal pesta ponggal pongal vaisakhi wilayah persekutuan sultan dipertua ehsan
 mertua ipar meninggal dunia arwah kematian pengebumian jenazah demam jaga punch punched punching
 tanya bertanya beritahu memberitahu maklumkan maklum makluman hubungi harap pasal tentang mengenai berkenaan soal sikit sekejap kejap jap khabar assalamualaikum waalaikumsalam sebenarnya walau walaupun bagaimanapun selain namun kemudian akhirnya seterusnya
 moment reliable finish narrowly source walk clash briefing swap attend cannot buddy payday lunchtime wad
 abort absolutely accept accepted according achieve acknowledge action activate activity addition advance affect afford afraid agenda agreement ahead air alarm alert allocate allocation alone alternative amend amendment analyse analysis analyze anniversary announce announcement apart apologies
 apology appeal applicable appoint appropriate approximately archive area argue arrange arrangement arrive article aspect assess assessment asset assistance assume attempt attention author authorise authority authorize automatic avoid awesome background backup band bar base basis bed behalf behavior
 behaviour belong bench block blood body border borrow box bracket breakdown brief broad broken bulk burden cable cafeteria campaign canteen capacity capital care career carefully carpark catch category ceiling cell central certainly certify chain chairman challenge channel chapter character charge
 cheap cheers cheque circle circular circumstance city civil class clause clean clearly climate cloud club code collect collection college color colour combine comfortable command commence comment commit committee communicate community compare comparison compensation competent complaint completely
 complex comply component concerning condition conduct conference confidence confidential configure conflict confuse congratulate connect consent consequence consistent consult contact contain content context contractors convenient convert cool cooperate coordinate copy core corner countersign
 country county couple court credit crisis criteria critical culture cup currency custom customise customize damage danger dark database deactivate deal debit debt decision declare decline declined decrease default defect defer define degree delay delegate deliver demand demote deny depart depend
 dependant dependants dependent dependents deploy deposit depth describe designate despite detach determine develop diary difference digital direct direction disagree disciplinary disconnect discount discover discuss discussion dismiss display dispute distance distribute district divide domestic
 doubt dozen drive drop duplicate duration ear eat economy education effect efficient effort eighty elaborate elder elect election electric electronic employ encash encourage endorse energy engage enjoy enquire enrol enroll ensure entirely entrance entry environment equipment equivalent essential
 establish estate estimate ethics evaluate event evidence examine exceed excellent except exception excess exchange exclude excluding excuse exemption exercise exist exit expand expensive experience expert explanation express extent eye face fact factor familiar far fault favor favour fax fear
 female festival fetch fewer fight film finalise finalize financial finger fire firm fiscal flag flat flexible flow focus folder foot force forecast foreign forever forget formal format former foundation frame freeze frequent fresh fully function fund future gain game gap gas gather gender gentle
 genuine girl glad glitch global gradual graduate grand graph ground grow growth guarantee guess habit hair hand harm health heart heat heavy height hide highlight historical hit hm hole honest host hot household huge human hurry hurt hybrid ideal identify identity ignore illegal image imagine
 impact implement importance impose improve improvement incident income incur indeed independent index indicate industry inform informal initiative input insist inspect install instance instant institution instrument intend intention interest interim international interns interpret interview
 introduce invest investigate investigation invite island joint jump justify kill knowledge label lack lady land language lapse lawyer leader lend length lesson liability life likely liquid loan locate location lodge logic lonely lookup loss loud lower machine mainly maintain majority male manner
 manual manufacture margin market married match material meaning measure medium member membership memo mention merge method middle migrate military mind minister minor mirror mission mistake mix mode model modern modify monitor mood moral mostly motion motor mountain mouth movement mutual narrow
 nation native natural nature nearby necessary neck negative neglect negotiate neighbour nervous neutral news newspaper noise nominate nose notebook notice novel nuclear nudge object objective obligation observe obtain obvious occasion occupation occur odd offence oil omit ongoing operate operation
 opinion opportunity oppose opposite oral orange order ordinary organise organize origin outcome outline output overlap overnight overpaid overpayment override owe owner pack package pain paint pair panel pantry paper paragraph participate particular particularly partly party passage passenger past
 paste path patient pattern pause peak penalty pension perfect perform perk perks personnel perspective phase photo phrase physical picture piece pilot pipe pitch plain plane plant platform play pleasant pleasure plenty pocket police political poor popular population port portion positive possess
 possibly post postpone pound poverty practical practice precise predict prefer premium prescription presence present president pressure pretty prevent primary principle prior priority prison prize proactive probable proceed produce profession professional profit program programme progress prohibit
 prompt proof property proportion proposal propose prospect protect protection proud prove provision publish pull pure purple purpose pursue push qualification qualify quantity queue quickly quiet quit quota quote race radio rail random range rank rapid rare rarely ratio raw react reaction realise
 realize reasonable reassign recalculate recall recent reception recipient reckon recognise recognize recommend recommendation recover recruit red redeem redo reduction redundancy redundant reflect refresh refund refusal regard region regret regular rehire reinstate relate relation relationship
 relative relax release relieve religion religious reload rely remark removal remuneration rename renew renewal rent repair repeat represent representative reputation requirement reread reschedule rescue resend reserve reset residence resident resist resolution resolve resource respect respond
 response responsibility restaurant restore restrict restriction resume retain retrieve retry reveal revenue reverse revert revise revision rewrite ride ring rise risk road roll roof root rota roughly round route routine rumour rural rush safety sake sale sample sanction satisfy scale scan scenario
 scene scheme school science scope score seal season seat secret sector secure seek seldom selection self seminar sense sensible sentence separate separately sequence series serious serve session settle settlement seventy severe shape sheet shelf shell shelter ship shirt shock shoe shoot shop
 shorten shot shoulder shout shut sight signal signature significant silence silent situation size skill skin sleep slight slowly smart smile smoke smooth social society soft software soil solid solution solve somehow sometime somewhat sooner sound space spare specifically spirit split spoke sport
 spot spread spring square stable stage stair stamp standard state statement station steady steal stick stock stomach storage story straight strange stream street strength stress stretch strict strike string structure struggle student stuff subject subscribe subsequent subsidy substance substitute
 succeed success successful sudden suffer sufficient sugar suit suitable summarise summarize superior supply suppose surely surface surprise survey suspect suspend sustain sweet symbol sympathy sync tackle tag tail talent tall tape target taste teach tear technique telephone television temperature
 template tend tension tenure term terminal terrible text theatre theme theory thick thorough threat throughout throw tidy tight tiny tired tone tool tooth topic totally touch tough tour tourist toward towards town track trade tradition trainees transaction transition translate trap treat treatment
 tree trend trial trick triple trouble truck trust truth tune typical ugly ultimate unblock undergo undertake undo unemployment unexpected unflag unfortunate uninstall unique unit united universal university unknown unlikely unlink unlock unpublish unset unsubscribe unusual upcoming upper upset
 urban urge usage useful user utility vacant validate valuable variable variation variety vary vast vehicle venue verbal version vessel victim video village violence virtual vision visit visitor vital voice volume voluntary volunteer vote voucher wake wall warm warn wash waste wave weak wealth
 weapon wear web webinar weigh weight welcome wet wheel whichever whilst wide wild wind wine winner wire wish withdraw withdrawal withhold witness woman women wonder wonderful workload workplace workshop world worry worth wrap wrongly yard yellow yield youth zone
`);

/** Common Malaysian given and family names. A word here is a name in any letter case, unless it is also in VOCAB
 * (rule 5). A denylist by nature: a name it does not list is caught only by rules 1, 2, 4 and 6. Lower case. */
const NAMES=list(`
 abdul abdullah abu adam adib adibah adlina afiq afiqah ahmad ahmed aidil aiman aina ainul aishah aisha aisyah akmal ali alia aliff alif alya amal amalina amani amin aminah amir amira amirah amirul anis anisah anuar anwar aqil aqilah arif ariff ariffin asyraf athirah atikah azam azhar azim aziz azizah azlan azlin azlina azman azmi azri azrul azura
 badrul baharuddin bakar danial danish dayang ehsan faiz faizal faizah farah farhan farhana farid farida faridah fariz fatimah fatin fauzi fauziah fazli firdaus hadi hafiz hafizah haikal hakim hakimi halim halimah hamid hamidah hamzah hana hanif hanis harith haris harun hasan hashim hasnah hassan hazim hazwani hidayah husna hussain hussein
 ibrahim idris ikhwan ilham iman imran intan irfan iskandar ismail izzat izzati jamal jamilah johan johari kamal kamarul kamaruddin khadijah khairi khairul khairunnisa khalid latifah liyana lokman luqman mahathir mahmud maisarah mariam maryam mastura mazlan megat mohamad mohamed mohammad mohammed mohd muhamad muhammad muhd munirah mustafa
 nabil nabila nabilah nadia nadiah nadzri najib najwa nasir nazri nik nisa noor nor nora noraini norazlina norhayati norizan norliza normah nur nurul nuraini nurfarah nurhidayah omar osman othman putri puteri qistina rafidah rahim rahimah rahman rahmat raihan rashid razak razali redzuan ridzuan rizal rohana rohani roslan rosli roslina rosnah rozita rusdi
 saadiah sabri safiah safwan saiful salleh salmah salina sayed shah sharifah shafiq shahrul shamsul sharif siti sofia sofea sophia suhaila suhaimi sulaiman suraya syafiq syafiqah syahirah syahmi syamsul syazwani syed taufik tengku umar umairah wahid wan yasmin yati yusof yusoff yusuf zahid zaid zainab zainal zainuddin zaiton zakaria zaki zaleha zamri zarina zikri zul zulaikha zulkifli zulkarnain zuraidah
 chan chang chee chen cheng cheong chew chia chin ching chong choo chow choong chua chuah chun fang fei fong foo fook gan goh guan hao heng hock hong hooi hua huang hui jia jian jie jing kah kai kang keat keong khoo kian kim kit koh kok kong kuan kwang lai lam lau lee leong li lian liang liew lim lin ling liu loh loke loo looi mah meng ming mun ng ngu
 ong ooi pei peng phang phua poh pui quah seng shen siang siew sim sin siong soh soo sze tai tan tang tay teck tee teh teng teo teoh thong tian ting tiong toh tong tze wai wang wee wei wen weng wong woo woon wu xin xuan yan yap yee yen yeo yeoh yew yi yin ying yip yong yuan yuen zhang zhen zheng zhi zhou
 aarav anand anita arjun arun ashok balakrishnan bala chandran deepa devi dinesh ganesh gopal govind indra kannan karthik kavitha krishnan kumar kumaran lakshmi letchumi logan mahendran mala mani manickam meena mohan murali murugan muthu muthusamy nair naidu narayanan navin prakash prem priya raj rajan rajendran rajesh raju ram raman ramasamy ramesh rani ravi revathi
 saravanan sarojini selvam selvi shanti shankar singh kaur siva sivakumar subramaniam sundaram suresh surya thivya thiru uma usha vasantha vijay vikram vimala vinod
 aaron adrian alan albert alex alexander alice alicia amanda amy andrew andy angela anna anne anthony ben benjamin brian bryan carmen catherine charles cheryl chloe chris christina christine christopher cindy daniel darren david dennis derek diana edward edwin elaine eleanor elizabeth emily emma eric esther eugene evelyn fiona florence frances frank
 gary george gloria hannah harry helen henry ian irene isaac ivan jack jacob james jane janet jason jeffrey jennifer jenny jeremy jessica jimmy joanne joe joel john johnny jonathan joseph joshua joyce judy julia julian justin karen katherine kelly kelvin kenneth kenny kevin laura lawrence leonard lily linda lisa louis lucas lucy
 maggie marcus margaret maria marie martin mary matthew melissa michael michelle nancy natalie nathan nicholas nicole oliver olivia patricia patrick paul peter philip rachel raymond rebecca richard robert roger ronald ryan sally sam samantha samuel sandra sara sarah scott sean sharon shirley simon sophie stanley stephanie stephen steven susan sylvia
 terence teresa thomas timothy tommy tony vanessa victor victoria vincent vivian wendy william winnie yvonne zoe
 will mark bill rose sunny may june april joy grace faith hope dawn sue long low young man sun soon see law saw song yang min ah hari kasih mei jun jaya
`);

/** Markers that join the two halves of a name. ALWAYS has no other meaning. SLASH and WEAK do ("A/L balance" is annual
 * leave, "anak saya" is my child), so they join only as rule 1 says. */
const ALWAYS=list('binti bte bnti ibni');
const SLASH=list('a/l a/p s/o d/o');
const WEAK=list('bin bt anak ak');
const TITLES=list('encik en puan pn cik tuan dato datuk datin dr mr mrs ms miss madam mdm sir haji hj hajah hjh kak abang bang pak mak uncle aunty auntie cikgu ustaz ustazah prof');
const EVERYDAY_TITLES=list('miss sir ms en bang');
const MONTHS=list('may june april mei jun');
/** Ambiguous words that also open a question ("Will Aisyah be back?"): dropped from a name when a bare verb follows it. */
const OPENERS=list('will may mark bill hope sue see');
/** Ambiguous words that join a neighbouring name in lower case too ("tan mei ling", "nor azlina"). */
const LEAN=list('mei jun nor');
const PRONOUNS=list('i you we they he she it my our your their the this that these those there me us');
/** After a name: what a person does or is. */
const FOLLOW=list(`is was has had will would can could should did does said says asked told wants wanted needs needed took takes applied resigned joined left works worked reports called emailed went came got gets
 isn't wasn't hasn't didn't doesn't won't can't cuti sakit mc ada sudah dah belum tak tidak akan telah masih nak mahu minta mohon kata cakap pergi datang balik kerja ambil`);
/** After the first word of a sentence, these also show it is a person ("Thineswaran please approve"). */
const OPENING_FOLLOW=list('on still also already please pls plz tolong sila');
/** Before a name: someone is asked, told or reminded. */
const ASKED=list('ask asked asking tell told remind reminded inform informed call called email emailed message messaged contact contacted thank thanked cc tanya beritahu maklumkan hubungi');
const BEFORE=list('for with from to by and or dan atau untuk dengan daripada kepada oleh is was does did has can will could should would if when because that but so then');
const DATE_WORDS=list('bulan pada in of next last this every until till since during hingga sampai awal akhir');
const AWAY=list('sick away absent cuti sakit mc off');
const LEAVE_WORDS=list('leave mc medical maternity annual unpaid sick cuti holiday vacation duty shift probation standby');
const BARE=list('be take get have apply come go join work cover approve need claim receive see check help submit sign attend return start leave resign know do make give send call email reply review update change cancel request ask tell pay clock still also not ever please');
const AUX=list('does did will can has is was could should would had are');
const STATE=list('have get earn make take receive owe on coming working still back away sick absent around available approve approved apply applied need know want in at free cover covering cuti sakit ok okay fine leaving joining resign resigned');
const ORDINALS=list('st nd rd th hb');

/** The harness's own placeholders, handles, removal markers and withheld-text marker: never read as words. */
const OWN_MARKS='\\{\\{[FT]\\d+\\}\\}|\\bref-\\d+\\b|\\[(?:record_id|email|ic|tax_number|epf|socso|passport|phone|bank_account) removed\\]|'
 +HARNESS_SPEC.history.text.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&');
const MARKS=new RegExp(OWN_MARKS,'gu');
/** In what a tool returns, a product path or web address is left whole as well, so a link the reply check must
 * recognise is never cut. The person's own words, the history and the memory are read like any text, links included. */
const MARKS_AND_LINKS=new RegExp(OWN_MARKS+'|(?:https?:\\/\\/|www\\.)\\S+|(?<![\\p{L}\\p{N}])\\/[a-z0-9_\\-./#?=&%]+','gu');
const WORD=/(?<![\p{L}\p{N}])(?:a\/l|a\/p|s\/o|d\/o)(?![\p{L}\p{N}])|\p{L}[\p{L}\p{M}\p{N}]*(?:['’]\p{L}+)*/giu;
const CONTRACTED=/['’](?:t|m|re|ve|ll|d)$/i;

type Kind='name'|'ambig'|'ordinary'|'unknown'|'title'|'particle'|'initial';
type Token={start:number;end:number;lower:string;kind:Kind;cap:boolean;upper:boolean;first:boolean;tight:boolean;possessive:boolean;loose:boolean;gap:string};
type Range={start:number;end:number};
export type TypedNamePart='question'|'history'|'memory'|'tools';
export class TypedNameFailure extends Error{constructor(){super('The typed-name step could not vouch for its output.');this.name='TypedNameFailure';}}

/** How the ledger and this step compare two names: letter case and spacing never make two people of one. */
export const typedNameKey=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/’/g,'\'').replace(/\s+/g,' ').trim();

function marked(text:string,marks:RegExp):Range[]{return [...text.matchAll(marks)].map(match=>({start:match.index??0,end:(match.index??0)+match[0].length}));}
/** True for an inflected ordinary word ("payslips", "approving", lower-case "bolehkah"). A capitalised word is only ever
 * read as a plural or an -ing form, so "Sayed" is never taken for "say"; a stem under three letters never counts. */
function inflected(lower:string,cased:boolean):boolean{
 const stems:string[]=[];const cut=(suffix:string,put='')=>{if(lower.endsWith(suffix)&&lower.length-suffix.length>=3)stems.push(lower.slice(0,-suffix.length)+put);};
 cut('s');cut('es');cut('ies','y');cut('ing');cut('ing','e');
 if(!cased){cut('ed');cut('d');cut('ly');cut('er');cut('ers');cut('ment');cut('kah');cut('lah');cut('nya');cut('ku');cut('mu');cut('kan');cut('an');
  for(const prefix of ['di','ber','ter','mem','men','meng','me','pe','se'])if(lower.startsWith(prefix)&&lower.length-prefix.length>=4)stems.push(lower.slice(prefix.length));}
 return stems.some(stem=>VOCAB.has(stem)||(stem.length>3&&stem[stem.length-1]===stem[stem.length-2]&&VOCAB.has(stem.slice(0,-1))));
}
function tokenise(text:string):Token[]{
 const skipped=marked(text,MARKS),out:Token[]=[];let skip=0;
 for(const match of text.matchAll(WORD)){
  const start=match.index??0;let raw=match[0];
  while(skip<skipped.length&&skipped[skip].end<=start)skip++;
  if(skip<skipped.length&&skipped[skip].start<start+raw.length)continue;
  const possessive=raw.length>2&&/['’]s$/i.test(raw);if(possessive)raw=raw.slice(0,-2);
  const lower=typedNameKey(raw),cased=/\p{Lu}/u.test(raw),cap=/^\p{Lu}/u.test(raw)&&/\p{Ll}/u.test(raw),upper=raw.length>1&&cased&&!/\p{Ll}/u.test(raw);
  const previous=out.length?out[out.length-1]:null,gap=text.slice(previous?previous.end:0,start);
  const abbreviated=previous!==null&&/^\.[ \t]*$/.test(gap)&&(previous.kind==='initial'||previous.kind==='title');
  const kind:Kind=/\p{N}/u.test(raw)?'ordinary':ALWAYS.has(lower)||SLASH.has(lower)||WEAK.has(lower)?'particle':TITLES.has(lower)?'title':raw.length===1?(cased&&raw!=='I'?'initial':'ordinary')
   :CONTRACTED.test(raw)?'ordinary':NAMES.has(lower)?(VOCAB.has(lower)?'ambig':'name'):VOCAB.has(lower)?'ordinary':'unknown';
  out.push({start,end:start+raw.length,lower,kind,cap,upper,possessive,gap,loose:kind==='unknown'&&inflected(lower,cased),
   first:previous===null||(/[.?!\n]/.test(gap)&&!abbreviated),tight:previous!==null&&!previous.possessive&&(/^[ \t]{1,3}$/.test(gap)||gap==='-'||abbreviated)});
 }
 return out;
}

/** The names in one text, and what to look for everywhere else in the turn. Text only: see the header. */
export function findTypedNames(text:string):Readonly<{spans:readonly Range[];propagate:readonly string[]}>{
 const t=tokenise(text),n=t.length,is:boolean[]=new Array<boolean>(n).fill(false);
 // A word all in capitals counts as capitalised when it has five letters or more (a shorter one is read as an
 // abbreviation: KL, MC, SOP), or when the whole message is typed in capitals and so carries no capital letters to read.
 const worded=t.filter(token=>token.end-token.start>1),shout=worded.length>=3&&worded.every(token=>token.upper);
 const capital=(token:Token)=>token.cap||(token.upper&&(shout||token.lower.length>=5));
 const before=(i:number)=>i>0&&!t[i].first?t[i-1]:null,after=(i:number)=>i+1<n&&!t[i+1].first?t[i+1]:null;
 const tightBefore=(i:number)=>i>0&&t[i].tight,tightAfter=(i:number)=>i+1<n&&t[i+1].tight;
 const numbered=(i:number)=>/\d[ \t]*$/.test(t[i].gap)||(i>0&&t[i].tight&&ORDINALS.has(t[i-1].lower))||/^(?:['’]s)?[ \t]*\d/.test(text.slice(t[i].end,t[i].end+6));
 const plainUnknown=(token:Token)=>token.kind==='unknown'&&!token.loose;
 // Rules 3 and 4: the list, and a capitalised word that is not an ordinary word, inside a sentence.
 for(let i=0;i<n;i++)if(t[i].kind==='name'||(plainUnknown(t[i])&&capital(t[i])&&!t[i].first))is[i]=true;
 // Rule 2: the word after a title. A title that is also an everyday word ("miss", "sir") in lower case needs a listed
 // or capitalised word after it: "I miss punch" names nobody.
 for(let i=0;i+1<n;i++){const title=t[i],next=t[i+1];if(title.kind!=='title'||!next.tight||next.kind==='title'||next.kind==='particle')continue;
  const everyday=EVERYDAY_TITLES.has(title.lower)&&!capital(title);
  if(next.kind==='name'||(!everyday&&plainUnknown(next)&&next.lower.length>=3)||(capital(next)&&(next.kind!=='ordinary'||capital(title))))is[i+1]=true;}
 // Rule 1: a marker and the words it joins. binti, bte and ibni always join. The others join when one neighbour looks
 // like a name and the other could be one; the slash markers also when both neighbours are words on neither list.
 const strong=(i:number)=>is[i]||t[i].kind==='name'||((t[i].kind==='ambig'||plainUnknown(t[i]))&&capital(t[i]));
 const open=(i:number)=>strong(i)||plainUnknown(t[i])||capital(t[i]);
 for(let i=1;i+1<n;i++){const marker=t[i];if(marker.kind!=='particle'||!marker.tight||!t[i+1].tight)continue;
  if([t[i-1].kind,t[i+1].kind].some(kind=>kind==='title'||kind==='particle'))continue;
  const joins=ALWAYS.has(marker.lower)||(strong(i-1)&&open(i+1))||(strong(i+1)&&open(i-1))||(SLASH.has(marker.lower)&&plainUnknown(t[i-1])&&plainUnknown(t[i+1]));
  if(joins){is[i-1]=true;is[i]=true;is[i+1]=true;}}
 /** "May is on leave", "Is May on leave", "Mei cuti": a month word that is plainly a person. */
 const away=(i:number)=>{let at=i+1;if(at<n&&!t[at].first&&(t[at].lower==='is'||t[at].lower==='was'))at++;if(at>=n||t[at].first)return false;
  return AWAY.has(t[at].lower)||(t[at].lower==='on'&&at+1<n&&!t[at+1].first&&LEAVE_WORDS.has(t[at+1].lower));};
 // Rule 5, and rule 4 for the first word of a sentence: both depend on their neighbours, so repeat until settled.
 const settle=()=>{for(let round=0;round<4;round++){let changed=false;
  for(let i=0;i<n;i++){if(is[i])continue;const token=t[i],previous=before(i),next=after(i);
   if(token.kind==='ambig'){
    const beside=(tightBefore(i)&&is[i-1])||(tightAfter(i)&&is[i+1]),label=tightAfter(i)&&t[i+1].kind==='ordinary'&&t[i+1].cap;
    if(beside&&(capital(token)||(LEAN.has(token.lower)&&!numbered(i)&&!(previous&&DATE_WORDS.has(previous.lower)))))is[i]=true;
    else if(!capital(token))continue;
    else if(tightAfter(i)&&t[i+1].kind==='ambig'&&capital(t[i+1])&&!MONTHS.has(t[i+1].lower)){is[i]=true;is[i+1]=true;}
    else if((next&&PRONOUNS.has(next.lower))||label)continue;
    else if(MONTHS.has(token.lower)){if(!numbered(i)&&((previous&&ASKED.has(previous.lower))||away(i)))is[i]=true;}
    else if(token.possessive||(next&&FOLLOW.has(next.lower))||(previous&&(BEFORE.has(previous.lower)||ASKED.has(previous.lower))))is[i]=true;
   }else if(plainUnknown(token)&&token.first&&capital(token)){
    const listed=i+2<n&&!t[i+1].first&&!t[i+2].first&&is[i+2]&&(t[i+1].lower==='and'||t[i+1].lower==='dan');
    // "Thineswaran, please approve": the person is addressed. Sentence adverbs ("Unfortunately, ...") are ordinary words.
    const addressed=i+1<n&&!token.possessive&&/^,[ \t]/.test(t[i+1].gap)&&!t[i+1].first;
    const paired=i+1<n&&is[i+1]&&/^[ \t]*&[ \t]*$/.test(t[i+1].gap);
    if(token.possessive||(next&&(FOLLOW.has(next.lower)||OPENING_FOLLOW.has(next.lower)))||(tightAfter(i)&&is[i+1])||listed||addressed||paired)is[i]=true;
   }
   if(is[i])changed=true;}
  if(!changed)break;}};
 settle();
 // Rule 6: a lower-case word on neither list, in a person frame.
 for(let i=0;i<n;i++){const token=t[i];if(is[i]||!plainUnknown(token)||token.cap||token.upper||token.lower.length<3)continue;
  const previous=before(i),next=after(i);
  if(token.possessive||(previous&&ASKED.has(previous.lower))){is[i]=true;continue;}
  if(!previous||!AUX.has(previous.lower)||!next)continue;
  if(STATE.has(next.lower))is[i]=true;
  else if(plainUnknown(next)&&!next.cap&&!next.upper&&next.lower.length>=3&&i+2<n&&!t[i+2].first&&STATE.has(t[i+2].lower)){is[i]=true;is[i+1]=true;}}
 // Initials beside a name ("S. Rajan", "Tan K. L.") belong to it.
 for(let pass=0;pass<2;pass++)for(let i=0;i<n;i++)if(!is[i]&&t[i].kind==='initial'&&((tightBefore(i)&&is[i-1])||(tightAfter(i)&&is[i+1])))is[i]=true;
 settle();
 const spans:Range[]=[],propagate=new Set<string>();
 const carried=(token:Token)=>token.kind==='name'||plainUnknown(token);
 for(let i=0;i<n;i++){if(!is[i])continue;let from=i,to=i;while(to+1<n&&is[to+1]&&t[to+1].tight)to++;
  i=to;
  if(to>from&&t[from].first&&t[from].kind==='ambig'&&OPENERS.has(t[from].lower)){const next=after(to);if(next&&BARE.has(next.lower))from++;}
  const part=t.slice(from,to+1);if(!part.some(token=>token.kind!=='particle'&&token.kind!=='initial'))continue;
  const span={start:t[from].start,end:t[to].end};spans.push(span);
  if(part.length>1||carried(part[0]))propagate.add(typedNameKey(text.slice(span.start,span.end)));
  if(part.length>1)for(const token of part)if(carried(token)&&token.lower.length>=3)propagate.add(token.lower);}
 return Object.freeze({spans:Object.freeze(spans),propagate:Object.freeze([...propagate])});
}

/** Every string inside a JSON-like value, changed by `change`; keys, numbers and structure are kept. */
export function mapStrings(value:unknown,change:(text:string)=>string):unknown{
 if(typeof value==='string')return change(value);
 if(Array.isArray(value))return value.map(item=>mapStrings(item,change));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,mapStrings(child,change)]));
 return value;
}

export type TypedNameParts=Readonly<{question:string;goal:string|null;note:string|null;history:readonly string[]}>;
export type TypedNameCounts=Readonly<{question:number;history:number;memory:number}>;
/** One turn's name step. `issue` records a name in the turn's ledger and returns its placeholder; the same name
 * (typedNameKey) must get the same placeholder, which the ledger guarantees. */
export class TypedNames{
 private known:RegExp|null=null;
 constructor(private readonly issue:(surface:string,part:TypedNamePart)=>string){}
 /** Finds the names in every part first, then replaces each of them in every part. Throws TypedNameFailure when the
  * text is over the spec's bound or a name it found is still in what it returns. */
 prepare(parts:TypedNameParts):Readonly<TypedNameParts&{counts:TypedNameCounts}>{
  const texts:(readonly [TypedNamePart,string])[]=[['question',parts.question] as const,...(parts.goal===null?[]:[['memory',parts.goal] as const]),...(parts.note===null?[]:[['memory',parts.note] as const]),
   ...parts.history.map(row=>['history',row] as const)];
  if(texts.reduce((sum,[,text])=>sum+text.length,0)>HARNESS_SPEC.typedNames.maxChars)throw new TypedNameFailure();
  const found=texts.map(([,text])=>findTypedNames(text)),surfaces=new Set(found.flatMap(row=>row.propagate));
  const escaped=[...surfaces].sort((a,b)=>b.length-a.length).map(surface=>surface.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&').replace(/ /g,'[ \\t]+').replace(/'/g,'[\'’]'));
  this.known=escaped.length?new RegExp('(?<![\\p{L}\\p{N}])(?:'+escaped.join('|')+')(?![\\p{L}\\p{N}])','giu'):null;
  const counts={question:0,history:0,memory:0};
  const done=texts.map(([part,text],index)=>{const result=this.replace(text,part,found[index].spans);if(part!=='tools')counts[part]+=result.count;return result.text;});
  if(done.some(text=>this.occurrences(text,MARKS).length>0))throw new TypedNameFailure();
  let at=1;const goal=parts.goal===null?null:done[at++],note=parts.note===null?null:done[at++];
  return Object.freeze({question:done[0],goal,note,history:Object.freeze(done.slice(at)),counts:Object.freeze(counts)});
 }
 /** A tool result after disclosure: every name already found this turn gets the placeholder it already has. No new
  * name is looked for here: what a tool returns is governed by the semantic model, not by this step. */
 inOutput(value:unknown):Readonly<{value:unknown;count:number}>{
  if(!this.known)return{value,count:0};
  let count=0;const changed=mapStrings(value,text=>{const result=this.replace(text,'tools',[]);count+=result.count;return result.text;});
  return{value:changed,count};
 }
 private occurrences(text:string,marks:RegExp):Range[]{
  if(!this.known)return[];
  const skipped=marked(text,marks),out:Range[]=[];let skip=0;
  for(const match of text.matchAll(this.known)){const start=match.index??0,end=start+match[0].length;
   while(skip<skipped.length&&skipped[skip].end<=start)skip++;
   if(skip<skipped.length&&skipped[skip].start<end)continue;
   out.push({start,end});}
  return out;
 }
 /** Overlapping finds become one name, so no part of either is left behind. */
 private replace(text:string,part:TypedNamePart,spans:readonly Range[]):{text:string;count:number}{
  const ranges=[...spans,...this.occurrences(text,part==='tools'?MARKS_AND_LINKS:MARKS)].sort((a,b)=>a.start-b.start||b.end-a.end);
  let out='',at=0,count=0;
  for(let i=0;i<ranges.length;i++){const start=ranges[i].start;let end=ranges[i].end;
   while(i+1<ranges.length&&ranges[i+1].start<end){end=Math.max(end,ranges[i+1].end);i++;}
   out+=text.slice(at,start)+this.issue(text.slice(start,end),part);at=end;count++;}
  return{text:out+text.slice(at),count};
 }
}
