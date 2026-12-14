/** ADR-0169, addendum of 14 December 2026 (AI-native S6a) — names in the person's own words never reach a model.
 *
 * The identifier screen (./reply-checks.ts) removes numbers; it leaves "Aisyah is on medical leave, who covers her?"
 * as written. This step replaces each name in the typed question, the kept history and the task memory with a text
 * placeholder from the turn's own ledger (./disclosure.ts typedName), the same `{{T#}}` the semantic-model disclosure
 * uses, so ./restore.ts shows the name again to the person who typed it and to nobody else.
 *
 * WHAT IT READS: text only. It takes no session, makes no database read and never asks whether a person exists, so
 * the same words are replaced for every caller, whoever they may see, and a made-up name is replaced exactly like a
 * colleague's. Read budget: 0 statements, 0 transactions. Work: a fixed number of passes over at most the spec's
 * maxChars, each linear in the text (the words are cut once and looked up in maps; no pattern is built from the names
 * found), under the spec's maxMillis ceiling, past which the turn fails closed.
 *
 * THE FORM IT READS, AND THE FORM THAT IS SENT (sendForm): invisible characters are removed (zero-width characters, the
 * soft hyphen, direction marks), every kind of space is one plain space, and a capital or small letter or a decimal
 * digit in another width or style is written as the Latin letter or plain digit it is (full-width and mathematical
 * letters and digits, ligatures, a letter followed by its combining accent), as are the full-width apostrophe, hyphen,
 * full stop and slash a name or a number is written with, and the full-width or small at sign of an email address, so
 * the identifier screen reads an address typed in a full-width input mode. Nothing else is rewritten. A number form
 * that is not a decimal digit (a superscript or subscript, a circled digit, a fraction), a superscript or subscript
 * letter and a symbol stay as typed, so a footnote mark typed against a number is never read as one more character of
 * it: the identifier screen reads this form, and must still see where a number starts and ends. The letters, marks
 * and punctuation of other scripts are sent as typed (folding them too would rewrite Thai sara am and Chinese
 * punctuation for no gain here), with one exception: the ideographic full stop typed where the first full stop of an
 * email address's domain belongs (after "aisyah@example", before "com", as a Chinese input method types it) is
 * written as a full stop, there and nowhere else, so the screen reads that address too and a sentence keeps its own
 * stop (STOPPED_DOMAIN). The zero-width joiner and non-joiner
 * are kept between two letters of a script other than Latin, Greek and Cyrillic, where they shape the word (Persian,
 * Hindi, Bengali); every other invisible character is removed from such text as from any other. A word is compared
 * without its accent when a stray combining mark is left on it or it has six letters or more ("áisyah" is Aisyah); a
 * shorter accented word is compared as written, because Vietnamese "làm", "tại" and "thông" are ordinary words, not
 * the listed names Lam, Tai and Thong. A digit ends a word ("Aisyah2" is Aisyah and a 2). Letters of a script other
 * than Latin, Greek or Cyrillic make a word of their own, so a Latin name written against Chinese or Thai text with
 * no space is still read as a word.
 *
 * THE RULE (spec typedNames.rule; a change to it or to the word lists below raises that and the spec version).
 * A word is part of a name when one of these holds:
 *  1. a marker joins it: binti, bte, ibni always; a/l, a/p, s/o, d/o, bin, bt, anak when a neighbour looks like a name
 *     ("Muthu a/l Raman"), so "my A/L balance" (annual leave) and "anak saya" (my child) are left alone;
 *  2. it follows a title (Encik, Puan, Cik, Dr, Mr, Dato', Kak, Uncle and so on); the title itself stays. A title at
 *     the end of a line takes a listed or capitalised word at the start of the next;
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
 * too: in the question, the history, the memory and in what a tool returns. A word of rule 5 found as a name is
 * carried only where it is written with a capital ("Grace", and "GRACE" as rule 4 reads capitals; never "grace"), and
 * is left where it is plainly the ordinary word: a month beside a number or after a date word ("15 May", "in May"), a
 * question word at the start of a sentence before a pronoun ("Will I", "Mark my") or before one name and a bare verb
 * ("Will Siti be back?" after "Is Will on leave?"), or before a capitalised ordinary word ("Hari Raya", "Long
 * Service").
 *
 * KNOWN GAPS, stated rather than hidden (each pinned in test/harness-typed-names.test.ts): a name on neither list that
 * is typed in lower case, or in fewer than five capitals, outside a person frame; a name that is also an ordinary word
 * when typed in lower case or without a person cue; a name word that is an ordinary word and is not on NAMES at all
 * ("How" in "Tan Kok How"), which stays as typed while the rest of the name is replaced; names not written in Latin
 * letters; a listed name of fewer than six letters typed in lower case with an accent ("zoë"); a look-alike letter
 * inside a lower-case name (a Cyrillic U+0430 or a Latin small capital for an "a" of "aisyah"); a name written in
 * circled or other enclosed letters, which are symbols and stay as typed; a listed name of fewer than six letters in
 * superscript or subscript letters outside a person frame (those stay as typed too, and a word of six letters or more
 * is still compared by its plain letters); two names joined into one word, as a soft
 * hyphen between them leaves them ("AisyahRahman"), with nothing to show a person; a word of rule 5 of fewer than
 * five letters, found with a capital and typed again all in capitals ("MARK" after "Mark"). Each still meets the
 * identifier screen and the semantic-model disclosure; none is claimed as covered.
 * This form alone can hide an identifier from the identifier screen (./reply-checks.ts): an invisible character typed
 * between an identifier and a letter or digit is removed here, and a full-width letter or digit typed against one is
 * written plain, and either way the screen would read one longer run and no identifier (an IC number, a zero-width
 * space, "2"). That cannot be helped in this file, so the runner screens the words as typed first and this form after
 * (./runner.ts, screened).
 * An email address is still no identifier to the screen when its full stop is a mark Unicode gives no full stop for (a
 * middle dot). A character the screen does not read as part of an address, typed before the at sign (an ideographic
 * full stop, a full-width plus sign), leaves what stands before it to be sent. An ideographic full stop after a domain
 * that already has a full stop is read as the end of a sentence, so a last part typed after it is sent. Accepted
 * over-removal: a word typed straight after the stop that ends a sentence, when the address itself was typed with it.
 * OVER-REPLACEMENT, accepted: a capitalised word on neither list that is not a person (a company, an unusual leave
 * type) is replaced too; once a word of rule 5 is found as a name, its capitalised form is replaced wherever it is
 * not plainly the ordinary word as above ("Hari ini" after "Hari Krishnan", "from May to June" after a person called
 * May); and a question word with a name after it stays one name where no bare verb follows, or where the turn knows
 * the two words as one name ("Will Tan be back?" after "Will Tan is my manager" sends one placeholder and no
 * "Will"). The reply restores it and a tool that returns it shows the same placeholder.
 *
 * It throws TypedNameFailure when it cannot vouch for its output; the runner then makes no model call. Pure, but for
 * the clock it reads to keep the ceiling. */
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
/** Every word list of the rule. test/harness-spec-v32.test.ts pins their sha256 beside the spec's typedNames.rule, so a
 * word cannot be added, removed or moved between lists without a new rule number. */
export const TYPED_NAME_LISTS:Readonly<Record<string,ReadonlySet<string>>>=Object.freeze({VOCAB,NAMES,ALWAYS,SLASH,WEAK,TITLES,EVERYDAY_TITLES,MONTHS,OPENERS,LEAN,PRONOUNS,FOLLOW,OPENING_FOLLOW,
 ASKED,BEFORE,DATE_WORDS,AWAY,LEAVE_WORDS,BARE,AUX,STATE,ORDINALS});

/** The harness's own placeholders, handles, removal markers and withheld-text marker: never read as words. */
const OWN_MARKS='\\{\\{[FT]\\d+\\}\\}|\\bref-\\d+\\b|\\[(?:record_id|email|ic|tax_number|epf|socso|passport|phone|bank_account) removed\\]|'
 +HARNESS_SPEC.history.text.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&');
const MARKS=new RegExp(OWN_MARKS,'gu');
/** In what a tool returns, a product path or web address is left whole as well, so a link the reply check must
 * recognise is never cut. The person's own words, the history and the memory are read like any text, links included. */
const MARKS_AND_LINKS=new RegExp(OWN_MARKS+'|(?:https?:\\/\\/|www\\.)\\S+|(?<![\\p{L}\\p{N}])\\/[a-z0-9_\\-./#?=&%]+','gu');
/** A word. Latin, Greek and Cyrillic letters make one word together, so a look-alike letter does not cut a name in two.
 * Letters of any other script make a word of their own, with a joiner the send form kept inside it. A digit is never
 * part of a word. */
const LETTER='(?:(?=\\p{L})[\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}])';
const WORD=new RegExp('(?<![\\p{L}\\p{N}])(?:a\\/l|a\\/p|s\\/o|d\\/o)(?![\\p{L}\\p{N}])|'
 +LETTER+'(?:'+LETTER+'|\\p{M})*(?:[\'’]'+LETTER+'(?:'+LETTER+'|\\p{M})*)*|\\p{L}(?:(?!'+LETTER+')[\\p{L}\\p{M}\\p{Join_Control}])*','giu');
const CONTRACTED=/['’](?:t|m|re|ve|ll|d)$/i;
const NOT_ASCII=/\P{ASCII}/u,LATIN=/\p{Script=Latin}/u,MARK=/\p{M}/u,DIGIT=/\p{N}/u;
const STARTS_WITH_CASED_LETTER=/^[\p{Lu}\p{Ll}\p{Lt}]/u,STARTS_WITH_DECIMAL=/^\p{Nd}/u,STARTS_WITH_PLAIN_DIGIT=/^[0-9]/;
/** A letter or mark that is seen, of a script that shapes its words with the zero-width joiner and non-joiner: any
 * script but the three a name word is read in, where a joiner inside a word would only hide a name. */
const SHAPED='(?![\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{Script=Common}\\p{Script=Inherited}\\p{Default_Ignorable_Code_Point}])[\\p{L}\\p{M}]';
/** A character that cannot be seen. The one that is kept is captured: a joiner or non-joiner (\p{Join_Control}) with
 * such a letter before it, marks on that letter allowed, and after it. */
const INVISIBLE=new RegExp('(\\p{Join_Control})(?<='+SHAPED+'\\p{M}{0,4}\\p{Join_Control})(?='+SHAPED+')|[\\p{Cf}\\p{Default_Ignorable_Code_Point}]','gu');
/** One character with the marks on it, where folding could change anything: a character outside ASCII, or an ASCII
 * character that carries a combining mark. */
const CLUSTER=/(?![\p{M}\p{ASCII}])[\s\S]\p{M}*|\p{ASCII}\p{M}+/gu;
/** The modifier-letter apostrophe (U+02BC): a letter to Unicode, an apostrophe to the person who typed it. */
const LETTER_APOSTROPHE=0x2bc;
/** The ideographic full stop (U+3002) and its half-width form (U+FF61): what the full-stop key types in a Chinese or
 * Japanese input method. They end a sentence, so they are sent as typed, except in the one place STOPPED_DOMAIN reads. */
const IDEOGRAPHIC_STOPS=String.fromCodePoint(0x3002,0xff61);
const HAS_IDEOGRAPHIC_STOP=new RegExp('['+IDEOGRAPHIC_STOPS+']'),EACH_IDEOGRAPHIC_STOP=new RegExp('['+IDEOGRAPHIC_STOPS+']','g');
/** The domain of an email address typed with that stop where its first full stop belongs ("aisyah@example" and "com"
 * with the stop between them): an at sign with an address character before it, a label of letters, digits and
 * hyphens, the stop, and each further label after a stop of either kind. A domain that has a full stop after its first
 * label is not read, because the stop after "hr@example.com" ends a sentence. Each at sign is read forward once, so
 * the work is the length of what it matches. */
const STOPPED_DOMAIN=new RegExp('(?<=[A-Za-z0-9._%+-])@[A-Za-z0-9-]+['+IDEOGRAPHIC_STOPS+'][A-Za-z0-9-]+(?:[.'+IDEOGRAPHIC_STOPS+'][A-Za-z0-9-]+)*','g');
const SPACES=/^[\p{Zs}\t]+$/u,FEW_SPACES=/^[\p{Zs}\t]{1,3}$/u,AFTER_STOP=/^\.[\p{Zs}\t]*$/u,LINE_AFTER_TITLE=/^\.?[\p{Zs}\t]*\r?\n[\p{Zs}\t]*$/u;
const NUMBER_BEFORE=/\p{Nd}[\p{Zs}\t]*$/u,NUMBER_AFTER=/^(?:['’]s)?[\p{Zs}\t]*\p{Nd}/u;
/** Between a question word and the bare verb of its sentence ("Will Siti be back?"): spaces before and after one
 * name. The second pattern is the same stretch once that name is a placeholder, so the check in prepare(), which
 * reads the text after the replacement, decides as the replacement did. */
const ONLY_SPACES=/^[ \t]+$/,ONE_NAME_BETWEEN=/^[ \t]+\{\{T\d+\}\}[ \t]+$/;
/** A name of more words than this is carried word by word, not as a whole, so one look-up stays short. */
const MAX_PHRASE=12;

type Kind='name'|'ambig'|'ordinary'|'unknown'|'title'|'particle'|'initial';
/** `tight`: joined to the word before as one name may be typed (a few spaces, a hyphen, an initial's full stop).
 * `joined`: the same with any number of spaces, for a name already known. `barred`: one of the harness's own marks
 * stands between this word and the one before. */
type Token={start:number;end:number;lower:string;kind:Kind;cap:boolean;upper:boolean;first:boolean;tight:boolean;joined:boolean;barred:boolean;possessive:boolean;loose:boolean;gap:string};
type Range={start:number;end:number};
/** A run of words, by their place in the text's word list: first and last, both included. */
type Span=readonly [number,number];
export type TypedNamePart='question'|'history'|'memory'|'tools';
export class TypedNameFailure extends Error{constructor(){super('The typed-name step could not vouch for its output.');this.name='TypedNameFailure';}}

/** The form the words are sent in, and the only form this step reads (see the header). The same text twice gives the
 * same result, and text already in this form is returned as it is. The identifier screen reads this form too, so it
 * never turns a footnote mark (a superscript, subscript or circled digit or letter) into a plain digit or letter: a
 * number may not grow a character it was not typed with. */
export function sendForm(text:string):string{
 if(!NOT_ASCII.test(text))return text;
 const folded=text.replace(INVISIBLE,'$1').replace(/\p{Zs}/gu,' ').replace(CLUSTER,cluster=>{
  if(cluster.codePointAt(0)===LETTER_APOSTROPHE)return '\''+cluster.slice(1);
  const form=cluster.normalize('NFKC');
  if(form===cluster)return cluster;
  // A capital or small letter in another width or style, or with its accent apart: the Latin letter it is. Never a
  // form with a number in it, and never a superscript or subscript letter (a modifier letter, or the ordinal marks
  // U+00AA and U+00BA, which are letters of no case): beside a passport or phone number those are footnote marks too.
  if(STARTS_WITH_CASED_LETTER.test(cluster))return LATIN.test(form)&&!DIGIT.test(form)?form:cluster;
  // A decimal digit in another width or style: the plain digit. A superscript, a circled digit or a fraction is not one.
  if(STARTS_WITH_DECIMAL.test(cluster))return STARTS_WITH_PLAIN_DIGIT.test(form)?form:cluster;
  // The apostrophe, hyphen, full stop and slash of a name or a number, and the at sign of an email address, in their
  // full-width or small form. No other sign is rewritten.
  return form==='\''||form==='-'||form==='.'||form==='/'||form==='@'?form:cluster;});
 // An email address typed with the ideographic full stop in its domain: a full stop there, and nowhere else.
 return HAS_IDEOGRAPHIC_STOP.test(folded)?folded.replace(STOPPED_DOMAIN,domain=>domain.replace(EACH_IDEOGRAPHIC_STOP,'.')):folded;
}
/** How one word is looked up and compared: lower case, one kind of apostrophe, and without its accent as the header says. */
function wordKey(raw:string):string{
 const lower=raw.toLowerCase().replace(/’/g,'\'');
 if(!NOT_ASCII.test(lower)||!LATIN.test(lower))return lower;
 const bare=lower.normalize('NFKD').replace(/\p{M}/gu,'');
 return MARK.test(lower)||bare.length>=6?bare:lower;
}
/** How the ledger compares two names: the send form, each word as wordKey gives it, any run of spaces as one. Letter
 * case, spacing, invisible characters and full-width letters never make two people of one. Everything that is not a
 * word is kept, so a tool's "May 2026" is never taken for a person typed as "May". */
export function typedNameKey(value:string):string{
 return sendForm(value).replace(WORD,word=>wordKey(word)).replace(/\s+/g,' ').trim();
}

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
/** The words of a text in the send form, in order, each read once. A word inside one of `marks` is not a word. */
function tokenise(text:string,marks:RegExp=MARKS):Token[]{
 const skipped=marked(text,marks),out:Token[]=[];let skip=0,barred=false;
 for(const match of text.matchAll(WORD)){
  const start=match.index??0;let raw=match[0];
  while(skip<skipped.length&&skipped[skip].end<=start){barred=true;skip++;}
  if(skip<skipped.length&&skipped[skip].start<start+raw.length)continue;
  const possessive=raw.length>2&&/['’]s$/i.test(raw);if(possessive)raw=raw.slice(0,-2);
  const end=start+raw.length,single=raw.length===1;
  const lower=wordKey(raw),cased=/\p{Lu}/u.test(raw),cap=/^\p{Lu}/u.test(raw)&&/\p{Ll}/u.test(raw),upper=!single&&cased&&!/\p{Ll}/u.test(raw);
  const previous=out.length?out[out.length-1]:null,gap=text.slice(previous?previous.end:0,start);
  const abbreviated=previous!==null&&AFTER_STOP.test(gap)&&(previous.kind==='initial'||previous.kind==='title');
  let kind:Kind=ALWAYS.has(lower)||SLASH.has(lower)||WEAK.has(lower)?'particle':TITLES.has(lower)?'title':single?(cased&&raw!=='I'?'initial':'ordinary')
   :CONTRACTED.test(raw)?'ordinary':NAMES.has(lower)?(VOCAB.has(lower)?'ambig':'name'):VOCAB.has(lower)?'ordinary':'unknown';
  // A digit written against a word. A listed name stays a name ("Aisyah2"), and so does a capitalised word of three
  // letters or more on neither list ("Thineswaran2"); a code stays an ordinary word ("TP3", "B40", "8A", "covid19").
  const numberAfter=!possessive&&end<text.length&&DIGIT.test(text[end]),numberBefore=start>0&&DIGIT.test(text[start-1]);
  if(numberAfter||(numberBefore&&single)){
   if(kind==='particle'||kind==='title'||kind==='initial')kind='ordinary';
   else if(kind==='unknown'&&!(raw.length>=3&&(cap||(upper&&raw.length>=5))))kind='ordinary';
  }
  out.push({start,end,lower,kind,cap,upper,possessive,gap,barred,loose:kind==='unknown'&&inflected(lower,cased),
   first:previous===null||(/[.?!\n]/.test(gap)&&!abbreviated),
   tight:previous!==null&&!previous.possessive&&(FEW_SPACES.test(gap)||gap==='-'||abbreviated),
   joined:previous!==null&&!previous.possessive&&(SPACES.test(gap)||gap==='-'||(AFTER_STOP.test(gap)&&previous.end-previous.start===1))});
  barred=false;
 }
 return out;
}
/** A number beside word `i`: "15 May", "3rd June", "May 2027". A word marked in `gone` is being replaced and counts as absent. */
const numbered=(t:readonly Token[],text:string,i:number,gone?:Uint8Array)=>NUMBER_BEFORE.test(t[i].gap)||(i>0&&t[i].tight&&!(gone&&gone[i-1])&&ORDINALS.has(t[i-1].lower))
 ||NUMBER_AFTER.test(text.slice(t[i].end,t[i].end+6));

type Found=Readonly<{t:readonly Token[];spans:readonly Span[];phrases:readonly (readonly string[])[];capitals:ReadonlyMap<string,boolean>}>;
/** The names in one text in the send form, and what to look for everywhere else in the turn: each name as its words
 * (`phrases`), and each word of rule 5 found with a capital (`capitals`: true when it was typed all in capitals).
 * Text only: see the header. */
function read(text:string):Found{
 const t=tokenise(text),n=t.length,is:boolean[]=new Array<boolean>(n).fill(false);
 // A word all in capitals counts as capitalised when it has five letters or more (a shorter one is read as an
 // abbreviation: KL, MC, SOP), or when the whole message is typed in capitals and so carries no capital letters to read.
 const worded=t.filter(token=>token.end-token.start>1),shout=worded.length>=3&&worded.every(token=>token.upper);
 const capital=(token:Token)=>token.cap||(token.upper&&(shout||token.lower.length>=5));
 const before=(i:number)=>i>0&&!t[i].first?t[i-1]:null,after=(i:number)=>i+1<n&&!t[i+1].first?t[i+1]:null;
 const tightBefore=(i:number)=>i>0&&t[i].tight,tightAfter=(i:number)=>i+1<n&&t[i+1].tight;
 const plainUnknown=(token:Token)=>token.kind==='unknown'&&!token.loose;
 // Rules 3 and 4: the list, and a capitalised word that is not an ordinary word, inside a sentence.
 for(let i=0;i<n;i++)if(t[i].kind==='name'||(plainUnknown(t[i])&&capital(t[i])&&!t[i].first))is[i]=true;
 // Rule 2: the word after a title. A title that is also an everyday word ("miss", "sir") in lower case needs a listed
 // or capitalised word after it: "I miss punch" names nobody.
 for(let i=0;i+1<n;i++){const title=t[i],next=t[i+1];if(title.kind!=='title'||next.kind==='title'||next.kind==='particle')continue;
  const everyday=EVERYDAY_TITLES.has(title.lower)&&!capital(title);
  // The title ends a line and the name starts the next ("Encik" / "Thineswaran to sign"): a listed word, or a
  // capitalised one that is not an ordinary word. A new line more often starts a new sentence, so nothing looser.
  if(!next.tight){if(!everyday&&!title.possessive&&LINE_AFTER_TITLE.test(next.gap)&&(next.kind==='name'||(capital(next)&&(next.kind==='ambig'||plainUnknown(next)))))is[i+1]=true;continue;}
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
    if(beside&&(capital(token)||(LEAN.has(token.lower)&&!numbered(t,text,i)&&!(previous&&DATE_WORDS.has(previous.lower)))))is[i]=true;
    else if(!capital(token))continue;
    else if(tightAfter(i)&&t[i+1].kind==='ambig'&&capital(t[i+1])&&!MONTHS.has(t[i+1].lower)){is[i]=true;is[i+1]=true;}
    else if((next&&PRONOUNS.has(next.lower))||label)continue;
    else if(MONTHS.has(token.lower)){if(!numbered(t,text,i)&&((previous&&ASKED.has(previous.lower))||away(i)))is[i]=true;}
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
 const spans:Span[]=[],phrases:string[][]=[],capitals=new Map<string,boolean>();
 const carried=(token:Token)=>token.kind==='name'||plainUnknown(token);
 for(let i=0;i<n;i++){if(!is[i])continue;let from=i,to=i;while(to+1<n&&is[to+1]&&t[to+1].tight)to++;
  i=to;
  if(to>from&&t[from].first&&t[from].kind==='ambig'&&OPENERS.has(t[from].lower)){const next=after(to);if(next&&BARE.has(next.lower))from++;}
  const part=t.slice(from,to+1);if(!part.some(token=>token.kind!=='particle'&&token.kind!=='initial'))continue;
  spans.push([from,to]);
  // What the rest of the turn is searched for: the whole name, each word of a longer name that is a name by itself,
  // and a word of rule 5 in the capitalised form it was found in (never in lower case: that is the ordinary word).
  if(part.length<=MAX_PHRASE&&(part.length>1||carried(part[0])))phrases.push(part.map(token=>token.lower));
  if(part.length>1)for(const token of part)if(carried(token)&&token.lower.length>=3)phrases.push([token.lower]);
  for(const token of part)if(token.kind==='ambig'&&capital(token))capitals.set(token.lower,token.upper||capitals.get(token.lower)===true);}
 return Object.freeze({t,spans,phrases,capitals});
}
/** The names in one text, and what the rest of a turn would be searched for. The text is read as given: pass it in
 * the send form (sendForm), as TypedNames.prepare does. Text only: see the header. */
export function findTypedNames(text:string):Readonly<{spans:readonly Range[];propagate:readonly string[];capitals:readonly string[]}>{
 const found=read(text);
 return Object.freeze({spans:Object.freeze(found.spans.map(([from,to])=>({start:found.t[from].start,end:found.t[to].end}))),
  propagate:Object.freeze([...new Set(found.phrases.map(phrase=>phrase.join(' ')))]),capitals:Object.freeze([...found.capitals.keys()])});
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
/** The names one turn knows, as a tree of their words: the first word leads to the words that may follow it. */
type Known={end:boolean;next:Map<string,Known>};
/** One turn's name step. `issue` records a name in the turn's ledger and returns its placeholder; the same name
 * (typedNameKey) must get the same placeholder, which the ledger guarantees. */
export class TypedNames{
 private readonly known=new Map<string,Known>();
 /** Words of rule 5 found as a name this turn, searched for in their capitalised form only. */
 private readonly capitals=new Map<string,boolean>();
 constructor(private readonly issue:(surface:string,part:TypedNamePart)=>string){}
 /** Finds the names in every part first, then replaces each of them in every part. What it returns is in the send
  * form. Throws TypedNameFailure when the text is over the spec's bound, when the work passes the spec's time
  * ceiling, or when a name it found is still in what it returns. */
 prepare(parts:TypedNameParts):Readonly<TypedNameParts&{counts:TypedNameCounts}>{
  const S=HARNESS_SPEC.typedNames,started=Date.now(),inTime=()=>{if(Date.now()-started>S.maxMillis)throw new TypedNameFailure();};
  const typed:(readonly [TypedNamePart,string])[]=[['question',parts.question] as const,...(parts.goal===null?[]:[['memory',parts.goal] as const]),...(parts.note===null?[]:[['memory',parts.note] as const]),
   ...parts.history.map(row=>['history',row] as const)];
  const size=(rows:readonly (readonly [TypedNamePart,string])[])=>rows.reduce((sum,[,text])=>sum+text.length,0);
  if(size(typed)>S.maxChars)throw new TypedNameFailure();
  const texts=typed.map(([part,text])=>[part,sendForm(text)] as const);
  if(size(texts)>S.maxChars)throw new TypedNameFailure();
  const found=texts.map(([,text])=>{inTime();return read(text);});
  for(const row of found)this.learn(row);
  const counts={question:0,history:0,memory:0};
  const done=texts.map(([part,text],index)=>{inTime();const ranges=this.hits(found[index].t,text,found[index].spans);if(part!=='tools')counts[part]+=ranges.length;
   return this.write(text,part,found[index].t,ranges);});
  // The check. What is about to be sent is cut into words again from nothing: no name this turn knows may be in it.
  for(const text of done){inTime();if(this.hits(tokenise(text),text,[]).length>0)throw new TypedNameFailure();}
  inTime();
  let at=1;const goal=parts.goal===null?null:done[at++],note=parts.note===null?null:done[at++];
  return Object.freeze({question:done[0],goal,note,history:Object.freeze(done.slice(at)),counts:Object.freeze(counts)});
 }
 /** A tool result after disclosure: every name already found this turn gets the placeholder it already has. No new
  * name is looked for here: what a tool returns is governed by the semantic model, not by this step. A string that
  * holds no such name is returned exactly as the tool gave it; one that does is returned in the send form. */
 inOutput(value:unknown):Readonly<{value:unknown;count:number}>{
  if(!this.known.size&&!this.capitals.size)return{value,count:0};
  const started=Date.now();let count=0;
  const changed=mapStrings(value,text=>{
   if(Date.now()-started>HARNESS_SPEC.typedNames.maxMillis)throw new TypedNameFailure();
   const plain=sendForm(text),t=tokenise(plain,MARKS_AND_LINKS),ranges=this.hits(t,plain,[]);
   if(!ranges.length)return text;
   count+=ranges.length;return this.write(plain,'tools',t,ranges);});
  return{value:changed,count};
 }
 private learn(found:Found):void{
  for(const phrase of found.phrases){let level=this.known,last:Known|undefined;
   for(const word of phrase){let node=level.get(word);if(!node){node={end:false,next:new Map<string,Known>()};level.set(word,node);}last=node;level=node.next;}
   if(last)last.end=true;}
  for(const [word,shouted] of found.capitals)this.capitals.set(word,shouted||this.capitals.get(word)===true);
 }
 /** Every run of words to replace in one text: the names the rules found there (`spans`), every name this turn knows,
  * and every capitalised word of rule 5 this turn found as a name. Each word is looked at once, so the work grows
  * with the text and not with how many names the turn knows. Runs that overlap come back as one, in text order. */
 private hits(t:readonly Token[],text:string,spans:readonly Span[]):Span[]{
  const n=t.length,reach=new Int32Array(n).fill(-1);let any=false;
  const take=(from:number,to:number)=>{if(to>reach[from])reach[from]=to;any=true;};
  for(const [from,to] of spans)take(from,to);
  // A known name: the longest one that starts at this word. Its words must follow one another as one name would.
  if(this.known.size)for(let i=0;i<n;i++){const start=this.known.get(t[i].lower);if(!start)continue;
   let node:Known=start,to=i,best=start.end?i:-1;
   while(to+1<n&&t[to+1].joined){const next:Known|undefined=node.next.get(t[to+1].lower);if(!next)break;node=next;to++;if(node.end)best=to;}
   if(best>=0){take(i,best);i=best;}}
  // A capitalised word of rule 5. It is left where it is plainly the ordinary word (the header lists the cases).
  // A neighbour that is itself being replaced, or stands across one of the harness's marks, counts as absent, so the
  // check in prepare(), which reads the text after the replacement, decides each of these the same way.
  if(this.capitals.size){
   const gone=new Uint8Array(n);for(let i=0,end=-1;i<n;i++){if(reach[i]>end)end=reach[i];if(i<=end)gone[i]=1;}
   for(let i=0;i<n;i++){const token=t[i];if(gone[i])continue;const shouted=this.capitals.get(token.lower);
    // Capitalised as rule 4 reads it, word by word: all in capitals counts from five letters, or when it was found so.
    if(shouted===undefined||!(token.cap||(token.upper&&(shouted||token.lower.length>=5))))continue;
    const previous=i>0&&!token.first&&!token.barred&&!gone[i-1]?t[i-1]:null,next=i+1<n&&!t[i+1].first&&!t[i+1].barred&&!gone[i+1]?t[i+1]:null;
    if(MONTHS.has(token.lower)&&(numbered(t,text,i,gone)||(previous!==null&&DATE_WORDS.has(previous.lower))))continue;
    if(token.first&&OPENERS.has(token.lower)&&next!==null&&PRONOUNS.has(next.lower))continue;
    if(token.first&&OPENERS.has(token.lower)&&i+1<n){
     // The question word of "Will Siti be back?": one name, then a bare verb, with only spaces between. The name is
     // either being replaced here (it starts its own run, since this word is in none) or is already one placeholder.
     let verb=-1;
     if(gone[i+1]){let end=reach[i+1];for(let j=i+2;j<=end;j++)if(reach[j]>end)end=reach[j];
      if(ONLY_SPACES.test(t[i+1].gap)&&end+1<n&&!gone[end+1]&&ONLY_SPACES.test(t[end+1].gap))verb=end+1;}
     else if(t[i+1].barred&&ONE_NAME_BETWEEN.test(t[i+1].gap))verb=i+1;
     if(verb>=0&&BARE.has(t[verb].lower))continue;}
    if(next!==null&&t[i+1].tight&&next.kind==='ordinary'&&next.cap)continue;
    take(i,i);}
  }
  if(!any)return[];
  const out:Span[]=[];
  for(let i=0;i<n;i++){if(reach[i]<0)continue;let end=reach[i];for(let j=i+1;j<=end;j++)if(reach[j]>end)end=reach[j];out.push([i,end]);i=end;}
  return out;
 }
 /** The text with each run replaced by the placeholder its words have this turn. */
 private write(text:string,part:TypedNamePart,t:readonly Token[],ranges:readonly Span[]):string{
  if(!ranges.length)return text;
  let out='',at=0;
  for(const [from,to] of ranges){const start=t[from].start,end=t[to].end;out+=text.slice(at,start)+this.issue(text.slice(start,end),part);at=end;}
  return out+text.slice(at);
 }
}
