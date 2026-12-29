"use strict";

// Nome em português dos tipos de som do modelo (AudioSet). O primeiro é o que aparece na tela; os outros servem à busca.
var RAW = [
  "Speech=fala,voz,falando", "Male speech, man speaking=homem falando,voz masculina", "Female speech, woman speaking=mulher falando,voz feminina",
  "Child speech, kid speaking=criança falando", "Conversation=conversa", "Narration, monologue=narração,narrador", "Babbling=balbucio,bebê",
  "Speech synthesizer=voz robótica,robô", "Shout=grito,gritando", "Yell=grito,berro", "Whoop=grito de festa", "Battle cry=grito de guerra", "Children shouting=crianças gritando",
  "Screaming=grito,berro,terror", "Whispering=sussurro,cochicho", "Laughter=risada,riso,gargalhada", "Baby laughter=risada de bebê", "Giggle=risadinha,riso",
  "Snicker=risada abafada,riso", "Belly laugh=gargalhada,risada", "Chuckle, chortle=risada,riso", "Crying, sobbing=choro,chorando", "Baby cry, infant cry=choro de bebê",
  "Whimper=choramingo", "Wail, moan=lamento,gemido", "Sigh=suspiro", "Singing=canto,cantando", "Choir=coral,coro", "Chant=canto,cântico", "Mantra=mantra",
  "Male singing=voz masculina cantando", "Female singing=voz feminina cantando", "Child singing=criança cantando", "Rapping=rap", "Humming=murmúrio cantado",
  "Groan=gemido", "Grunt=grunhido", "Whistling=assobio,assovio", "Breathing=respiração", "Snoring=ronco", "Gasp=susto,suspiro", "Pant=ofegante,respiração", "Cough=tosse",
  "Throat clearing=pigarro", "Sneeze=espirro", "Sniff=fungada", "Run=corrida,correndo", "Walk, footsteps=passos,caminhada,andando", "Chewing, mastication=mastigação,comendo",
  "Biting=mordida", "Gargling=gargarejo", "Burping, eructation=arroto", "Hiccup=soluço", "Fart=pum,peido", "Finger snapping=estalo de dedos", "Clapping=palmas",
  "Heart sounds, heartbeat=batimento cardíaco,coração", "Heart murmur=batimento cardíaco,coração", "Cheering=torcida,comemoração,plateia", "Applause=aplausos,palmas,plateia", "Chatter=burburinho,conversa",
  "Crowd=multidão,plateia", "Hubbub, speech noise, speech babble=burburinho,multidão", "Children playing=crianças brincando", "Animal=animal,bicho", "Domestic animals, pets=animal doméstico",
  "Dog=cachorro,cão", "Bark=latido,cachorro", "Howl=uivo,lobo", "Bow-wow=latido,cachorro", "Growling=rosnado", "Whimper (dog)=cachorro chorando", "Cat=gato", "Purr=ronronar,gato",
  "Meow=miado,gato", "Hiss=chiado,sibilo", "Caterwaul=miado,gato", "Horse=cavalo", "Clip-clop=galope,cavalo", "Neigh, whinny=relincho,cavalo", "Cattle, bovinae=boi,vaca,gado", "Moo=mugido,vaca",
  "Pig=porco", "Oink=porco", "Goat=cabra,bode", "Sheep=ovelha", "Chicken, rooster=galinha,galo", "Crowing, cock-a-doodle-doo=galo", "Duck=pato", "Quack=pato", "Goose=ganso",
  "Roaring cats (lions, tigers)=leão,tigre,rugido", "Roar=rugido", "Bird=pássaro,ave", "Bird vocalization, bird call, bird song=pássaro cantando", "Chirp, tweet=pássaro piando", "Pigeon, dove=pombo",
  "Crow=corvo", "Caw=corvo", "Owl=coruja", "Hoot=coruja", "Bird flight, flapping wings=bater de asas", "Insect=inseto", "Cricket=grilo", "Mosquito=mosquito", "Fly, housefly=mosca",
  "Buzz=zumbido", "Bee, wasp, etc.=abelha", "Frog=sapo", "Snake=cobra", "Rattle=chocalho", "Whale vocalization=baleia", "Guitar=guitarra,violão", "Electric guitar=guitarra",
  "Bass guitar=baixo", "Acoustic guitar=violão", "Piano=piano", "Electric piano=piano elétrico", "Organ=órgão", "Synthesizer=sintetizador", "Harpsichord=cravo", "Percussion=percussão", "Drum kit=bateria",
  "Drum machine=batida eletrônica,bateria eletrônica", "Drum=tambor,bateria", "Snare drum=caixa de bateria", "Rimshot=ba dum tss,bateria", "Drum roll=rufar de tambores,tambor", "Bass drum=bumbo", "Timpani=tímpano",
  "Cymbal=prato de bateria", "Hi-hat=chimbal", "Gong=gongo", "Marimba, xylophone=xilofone", "Glockenspiel=metalofone", "Vibraphone=vibrafone", "Orchestra=orquestra", "Brass instrument=metais", "French horn=trompa",
  "Trumpet=trompete", "Trombone=trombone", "Bowed string instrument=cordas", "String section=cordas", "Violin, fiddle=violino", "Cello=violoncelo", "Double bass=contrabaixo", "Flute=flauta", "Saxophone=saxofone",
  "Harp=harpa", "Bell=sino", "Church bell=sino de igreja,igreja", "Jingle bell=guizo,natal", "Bicycle bell=campainha de bicicleta", "Chime=carrilhão,sino", "Wind chime=sino dos ventos", "Harmonica=gaita", "Accordion=acordeão,sanfona",
  "Bagpipes=gaita de foles", "Scratching (performance technique)=scratch,dj,disco", "Rock music=rock", "Heavy metal=metal,rock", "Jazz=jazz", "Classical music=clássica", "Opera=ópera", "Hip hop music=hip hop", "Electronic music=eletrônica",
  "Ambient music=ambiente", "Christian music=cristã,louvor", "Gospel music=gospel", "Christmas music=natal", "Video game music=jogo", "Happy music=alegre", "Funny music=engraçada", "Sad music=triste", "Tender music=suave,delicada",
  "Exciting music=animada", "Angry music=agressiva", "Scary music=terror,assustadora,medo", "Lullaby=ninar", "A capella=voz sem instrumentos", "Vocal music=vocal", "Wind=vento", "Rustling leaves=folhas", "Wind noise (microphone)=vento",
  "Thunderstorm=tempestade,trovoada", "Thunder=trovão,raio", "Water=água", "Rain=chuva", "Raindrop=gota de chuva,pingo", "Rain on surface=chuva", "Stream=riacho,rio", "Waterfall=cachoeira", "Ocean=mar,oceano", "Waves, surf=ondas,mar",
  "Steam=vapor", "Gurgling=borbulhar", "Fire=fogo", "Crackle=crepitar,fogo", "Vehicle=veículo", "Boat, Water vehicle=barco", "Motorboat, speedboat=lancha", "Ship=navio", "Car=carro", "Motor vehicle (road)=carro",
  "Vehicle horn, car horn, honking=buzina", "Toot=buzina", "Honk=buzina", "Car alarm=alarme de carro", "Skidding=derrapagem,pneu", "Tire squeal=pneu cantando,freada", "Car passing by=carro passando", "Race car, auto racing=carro de corrida",
  "Truck=caminhão", "Air horn, truck horn=buzina de ar,corneta", "Reversing beeps=bipe de ré", "Bus=ônibus", "Emergency vehicle=viatura", "Police car (siren)=polícia,sirene", "Ambulance (siren)=ambulância,sirene",
  "Fire engine, fire truck (siren)=bombeiros,sirene", "Motorcycle=moto,motocicleta", "Traffic noise, roadway noise=trânsito", "Train=trem", "Train whistle=apito de trem", "Train horn=buzina de trem", "Subway, metro, underground=metrô",
  "Aircraft=avião", "Jet engine=jato,turbina", "Helicopter=helicóptero", "Fixed-wing aircraft, airplane=avião", "Bicycle=bicicleta", "Skateboard=skate", "Engine=motor", "Lawn mower=cortador de grama", "Chainsaw=motosserra",
  "Engine starting=motor ligando", "Accelerating, revving, vroom=acelerando,motor", "Door=porta", "Doorbell=campainha", "Ding-dong=campainha", "Sliding door=porta de correr", "Slam=batida de porta,porta,pancada", "Knock=batida na porta,toc toc",
  "Tap=toque,batidinha", "Squeak=rangido", "Drawer open or close=gaveta", "Dishes, pots, and pans=louça,panela", "Cutlery, silverware=talheres", "Chopping (food)=cortando comida", "Frying (food)=fritura", "Microwave oven=micro-ondas",
  "Water tap, faucet=torneira", "Toilet flush=descarga", "Vacuum cleaner=aspirador", "Zipper (clothing)=zíper", "Keys jangling=chaves", "Coin (dropping)=moeda", "Scissors=tesoura", "Shuffling cards=cartas", "Typing=digitando,teclado",
  "Typewriter=máquina de escrever", "Computer keyboard=teclado,digitando", "Writing=escrevendo,lápis", "Alarm=alarme", "Telephone=telefone", "Telephone bell ringing=telefone tocando", "Ringtone=toque de celular", "Dial tone=linha de telefone",
  "Busy signal=telefone ocupado", "Alarm clock=despertador", "Siren=sirene", "Civil defense siren=sirene", "Buzzer=campainha de erro,erro,errado", "Smoke detector, smoke alarm=alarme de incêndio", "Fire alarm=alarme de incêndio", "Foghorn=buzina de navio",
  "Whistle=apito", "Steam whistle=apito a vapor", "Mechanisms=mecanismo", "Clock=relógio", "Tick=tique,relógio", "Tick-tock=relógio,tique taque", "Gears=engrenagem", "Mechanical fan=ventilador", "Cash register=caixa registradora,dinheiro",
  "Printer=impressora", "Camera=câmera,foto", "Single-lens reflex camera=câmera,foto", "Tools=ferramenta", "Hammer=martelo", "Jackhammer=britadeira", "Sawing=serra", "Power tool=ferramenta elétrica", "Drill=furadeira", "Explosion=explosão",
  "Gunshot, gunfire=tiro,disparo,arma", "Machine gun=metralhadora,tiro", "Fusillade=tiroteio,tiro", "Artillery fire=canhão", "Cap gun=tiro,arma de brinquedo", "Fireworks=fogos de artifício", "Firecracker=bombinha,rojão", "Burst, pop=estouro,pop",
  "Eruption=erupção", "Boom=boom,estrondo", "Wood=madeira", "Chop=corte,machado", "Splinter=lasca,madeira", "Crack=estalo,rachadura", "Glass=vidro", "Chink, clink=tilintar,vidro", "Shatter=vidro quebrando,estilhaço",
  "Liquid=líquido", "Splash, splatter=respingo,água", "Slosh=líquido balançando", "Squish=som molhado,gosma", "Drip=gota,pingo", "Pour=despejando líquido", "Trickle, dribble=água escorrendo", "Gush=jorro", "Spray=spray", "Boiling=fervendo",
  "Sonar=sonar", "Arrow=flecha", "Whoosh, swoosh, swish=whoosh,passagem rápida,transição", "Thump, thud=baque,pancada", "Thunk=baque", "Basketball bounce=bola de basquete", "Bang=estrondo,batida,pancada", "Slap, smack=tapa",
  "Whack, thwack=pancada,golpe,soco", "Smash, crash=quebra,colisão,batida", "Breaking=quebrando", "Bouncing=quicando", "Whip=chicote", "Flap=bater de asas", "Scratch=arranhão", "Scrape=raspando", "Crushing=esmagando",
  "Crumpling, crinkling=papel amassado", "Tearing=rasgando,rasgo", "Beep, bleep=bipe,censura", "Ping=ping,notificação", "Ding=ding,notificação,acerto", "Clang=metal batendo", "Squeal=guincho", "Creak=rangido", "Rustle=farfalhar", "Clatter=barulho de objetos",
  "Sizzle=chiado,fritura", "Clicking=clique", "Rumble=ronco grave,tremor", "Plop=plop,gota", "Jingle, tinkle=tilintar,sininho", "Hum=zumbido", "Zing=zing", "Boing=boing,mola", "Crunch=crocante", "Silence=silêncio", "Echo=eco", "Noise=ruído",
  "Environmental noise=ruído de ambiente", "Static=estática,chiado", "White noise=ruído branco", "Pulse=pulso", "Television=televisão", "Radio=rádio", "Outside, urban or manmade=rua,cidade", "Outside, rural or natural=natureza,campo"
];

var MAP = {};
RAW.forEach(function (row) {
  var cut = row.lastIndexOf("=");
  MAP[row.slice(0, cut)] = row.slice(cut + 1).split(",");
});

// Rótulos que não dizem nada de útil sozinhos
var GENERIC = {};
["Music", "Sound effect", "Musical instrument", "Domestic animals, pets", "Inside, small room", "Inside, large room or hall", "Inside, public space",
  "Song", "Background music", "Theme music", "Soundtrack music", "Effects unit", "Sampler", "Noise", "Television", "Radio", "Field recording", "Sine wave", "Harmonic",
  "Wind instrument, woodwind instrument", "Plucked string instrument", "Keyboard (musical)", "Mallet percussion", "New-age music", "Independent music", "Pop music", "Jingle (music)",
  "Heart murmur", "Reverberation", "Mechanisms", "Livestock, farm animals, working animals", "Wild animals"].forEach(function (l) { GENERIC[l] = true; });

function names(label) {
  return Object.prototype.hasOwnProperty.call(MAP, label) ? MAP[label] : [];
}

module.exports = { names: names, GENERIC: GENERIC, MAPPED: Object.keys(MAP) };
