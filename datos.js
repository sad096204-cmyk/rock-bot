// Banco local del animador de grupo: chistes cortos y limpios,
// adivinanzas y trivia con su respuesta. Se elige al azar; las
// adivinanzas y la trivia se quedan «pendientes» en el chat hasta que
// alguien acierta o pide la respuesta (eso lo lleva logica.js).

export const CHISTES = [
  '¿Por qué los pájaros no usan Facebook? Porque ya tienen Twitter. 🐦',
  '¿Qué le dice un jaguar a otro jaguar? «Jaguar you?» 😄',
  '¿Por qué el libro de matemáticas estaba triste? Porque tenía demasiados problemas. 📚',
  '¿Qué hace una abeja en el gimnasio? ¡Zum-ba! 🐝',
  '¿Por qué los esqueletos no pelean entre ellos? Porque no tienen agallas. 💀',
  '¿Cuál es el colmo de un electricista? Que su mujer se llame Luz y sus hijos le sigan la corriente. ⚡',
  '¿Qué le dice el mar a la playa? Nada, solo saluda con la ola. 🌊',
  '¿Por qué la computadora fue al médico? Porque tenía un virus. 💻',
  '¿Qué hace un pez en el agua? ¡Nada! 🐠',
  '¿Cuál es el animal más antiguo? La cebra, porque está en blanco y negro. 🦓',
];

export const ADIVINANZAS = [
  {
    pregunta:
      'Blanca por dentro, verde por fuera. Si quieres que te lo diga, espera. ¿Qué es?',
    respuesta: 'la pera',
    claves: ['pera'],
  },
  {
    pregunta:
      'Tengo agujas y no sé coser, tengo números y no sé leer. ¿Qué soy?',
    respuesta: 'el reloj',
    claves: ['reloj'],
  },
  {
    pregunta: 'Cuanto más me quitas, más grande me vuelvo. ¿Qué soy?',
    respuesta: 'un hoyo',
    claves: ['hoyo', 'agujero'],
  },
  {
    pregunta:
      'Vuelo sin alas, lloro sin ojos. Donde quiera que voy, la oscuridad me sigue. ¿Qué soy?',
    respuesta: 'la nube',
    claves: ['nube'],
  },
  {
    pregunta: '¿Qué sube y baja sin moverse del sitio?',
    respuesta: 'la escalera',
    claves: ['escalera'],
  },
  {
    pregunta:
      'Soy alto cuando soy joven y corto cuando soy viejo. ¿Qué soy?',
    respuesta: 'una vela',
    claves: ['vela'],
  },
];

export const TRIVIA = [
  {
    pregunta: '¿Cuál es el planeta más cercano al Sol?',
    respuesta: 'Mercurio',
    claves: ['mercurio'],
  },
  {
    pregunta: '¿Cuántos lados tiene un hexágono?',
    respuesta: 'seis',
    claves: ['seis', '6'],
  },
  {
    pregunta: '¿Cuál es el océano más grande del mundo?',
    respuesta: 'el Pacífico',
    claves: ['pacifico'],
  },
  {
    pregunta: '¿Quién pintó la Mona Lisa?',
    respuesta: 'Leonardo da Vinci',
    claves: ['leonardo', 'da vinci'],
  },
  {
    pregunta: '¿Cuál es el río más largo de Cuba?',
    respuesta: 'el río Cauto',
    claves: ['cauto'],
  },
  {
    pregunta: '¿Cuántos minutos tiene una hora y media?',
    respuesta: '90 minutos',
    claves: ['90'],
  },
];

export function alAzar(lista, azar = Math.random) {
  return lista[Math.floor(azar() * lista.length)];
}
