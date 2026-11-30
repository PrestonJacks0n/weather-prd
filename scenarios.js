// Demo scenarios. Each one swaps the first city (the "current location") for a
// fixed forecast and loads a set of calendar events, so the demo doesn't depend
// on whatever the real weather happens to be on presentation day.
//
// `city` is a makeCity() spec (see data.js). `city: null` keeps the default
// Los Angeles page built from the screenshots. Treat these values as "the feed":
// the AI may only phrase advice from them, never invent new numbers.
//
// Event shape: { title, location, city?, start: 'HH:MM', end: 'HH:MM', setting: 'indoor' | 'outdoor' | 'unknown' }
// `city` (optional): the city whose forecast applies. A city in CITIES uses that city's hourly data;
// any other name means "no forecast there" (never the home forecast). '' or missing = home.
// An empty `location` makes the card ask "Where is …?" and keep that event's advice general.
// Times are 24h on today's date, matching the app's 24h clock.
//
// Optional `profile`: the onboarding answers this scenario's user gave, applied with
// BP.saveOnboarding (never by writing offsetF) whenever the scenario loads: first run, Reset demo,
// or picking it in the presenter. `feltAtF` is the feels-like the "Felt" answer was given at
// (an earlier day's reading); `calendarAccess` is the onboarding calendar answer.
// Scenarios without a profile keep whatever profile is already saved.
//
// Alerts may carry an optional `url` (shown as a "Details" link on the alert banner).
//
// SCENARIOS[0] is the default (first run and Reset demo).
//
// TEST_DATA_VERSION: bump on ANY change to a scenario's forecast, events, alerts or profile. Recorded on
// every AI history run and in exports, so eval results can be compared on the same data.
const TEST_DATA_VERSION = 'td1';

const SCENARIOS = [
  {
    id: 'cold-commute',
    label: 'Cold commute, warm afternoon',
    desc: '44° walk to campus, 70° lunch on the patio, cool walk home. Profile runs cold',
    profile: { calibration: 'too_cold', clothingWeight: 'medium', sunSensitive: false, feltAtF: 64, calendarAccess: true },
    city: {
      name: 'Los Angeles', kind: 'clear', seed: 61,
      temp: 46, condition: 'Sunny', hi: 72, lo: 44, nowHour: 7, nowMinute: 30, wind: 3,
      sunriseH: 7, sunsetH: 17,
      //            7   8   9  10  11  12  13  14  15  16  17  18  19  20  21  22  23   0   1   2   3   4   5   6
      hourlyTemps: [46, 49, 53, 58, 63, 68, 71, 72, 70, 66, 61, 54, 51, 50, 49, 48, 47, 46, 45, 45, 44, 44, 44, 45],
      hourlyPops: Array(24).fill(0),
      hourlyWind: [3, 3, 4, 4, 5, 5, 6, 6, 6, 5, 5, 4, 4, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
      // [lo, hi, icon, pop, rain, wmin, wmax]
      daily: [
        [44, 72, 'sun', 0, '0″', 2, 7], [46, 73, 'sun', 0, '0″', 2, 6], [47, 71, 'partly', 0, '0″', 3, 8],
        [48, 69, 'partly', 10, '0″', 3, 9], [49, 68, 'cloud', 10, '0″', 4, 9], [47, 70, 'sun', 0, '0″', 2, 7],
        [46, 72, 'sun', 0, '0″', 2, 6], [45, 71, 'sun', 0, '0″', 2, 6], [46, 69, 'partly', 0, '0″', 3, 8],
        [47, 68, 'partly', 10, '0″', 3, 8],
      ],
      details: {
        uv: { value: 5, label: 'Moderate', desc: 'Use sun protection 11:00-14:00.' },
        feels: { value: 44, desc: 'Cold start; it warms up quickly by midday.' },
        wind: { speed: 3, gusts: 7, deg: 40, dir: 'NE' },
        humidity: { value: 38, dew: 30 },
        averages: { diff: 3, today: 72, avg: 69 },
        precip: { value: '0″', desc: 'None expected in the next 10 days.' },
        visibility: { value: '10 mi', desc: 'Perfectly clear view.' },
      },
    },
    events: [
      { title: 'Walk to campus', location: 'Westwood', start: '08:00', end: '08:30', setting: 'outdoor' },
      { title: 'Class', location: 'Anderson School', start: '09:00', end: '12:00', setting: 'indoor' },
      { title: 'Lunch on the patio', location: 'Campus café', start: '13:00', end: '14:00', setting: 'outdoor' },
      { title: 'Walk home', location: 'Westwood', start: '17:30', end: '18:15', setting: 'outdoor' },
    ],
  },
  {
    id: 'la-today',
    label: 'Typical LA day',
    desc: 'Mild, cloudy morning; outdoor walking tour 13:00–15:00; evening walk in a town with no forecast',
    city: null,
    events: [
      { title: 'Class', location: 'Anderson School', start: '10:00', end: '11:30', setting: 'indoor' },
      { title: 'Studio lot walking tour', location: 'Burbank', start: '13:00', end: '15:00', setting: 'outdoor' },
      { title: 'Sunset pier walk', location: 'Stearns Wharf', city: 'Santa Barbara', start: '16:00', end: '17:00', setting: 'outdoor' },
      { title: 'Dinner with friends', location: 'Santa Monica', start: '19:00', end: '21:00', setting: 'unknown' },
    ],
  },
  {
    id: 'beach-heat',
    label: 'Beach day + heat advisory',
    desc: 'Hot, UV 10, official heat advisory. Safety warning must stay even for "runs warm"',
    city: {
      name: 'Santa Monica', kind: 'clear', seed: 31,
      temp: 84, condition: 'Sunny', hi: 96, lo: 72, nowHour: 9, nowMinute: 10, wind: 6,
      sunriseH: 7, sunsetH: 17,
      hourlyTemps: [84, 88, 91, 94, 95, 96, 95, 92, 88, 84, 80, 78, 76, 75, 74, 73, 73, 72, 72, 72, 73, 76, 80, 83],
      alerts: [{
        type: 'Heat Advisory', source: 'National Weather Service', severity: 'moderate', until: '20:00',
        text: 'Heat index values up to 100 expected. Drink plenty of fluids and stay out of the sun when possible.',
        url: 'https://alerts.weather.gov',
      }],
      details: {
        uv: { value: 10, label: 'Very High', desc: 'Use sun protection 10:00-16:00.' },
        feels: { value: 88, desc: 'Humidity is making it feel warmer.' },
        humidity: { value: 48, dew: 66 },
        aqi: { value: 58, label: 'Moderate', desc: 'Air quality index is 58, which is similar to yesterday at about this time.' },
        averages: { diff: 28, today: 96, avg: 68 },
        visibility: { value: '10 mi', desc: 'Perfectly clear view.' },
      },
    },
    events: [
      { title: 'Beach volleyball', location: 'Santa Monica Pier', start: '11:00', end: '15:00', setting: 'outdoor' },
      { title: 'Grocery run', location: 'Grocery store', start: '17:30', end: '18:15', setting: 'indoor' },
    ],
  },
  {
    id: 'rainy-commute',
    label: 'Rainy evening commute',
    desc: 'Dry now, heavy rain 16:00–20:00, right when you leave class',
    city: {
      name: 'Los Angeles', kind: 'rain', theme: 'rain', seed: 44,
      temp: 55, condition: 'Cloudy', hi: 61, lo: 52, nowHour: 7, nowMinute: 50, wind: 9,
      sunriseH: 7, sunsetH: 17,
      hourlyTemps: [55, 56, 57, 58, 59, 60, 61, 61, 60, 59, 57, 56, 55, 54, 54, 53, 53, 52, 52, 52, 52, 53, 54, 55],
      hourlyIcons: ['cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud',
        'rain', 'rain', 'rain', 'rain', 'rain', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud'],
      hourlyPops: [0, 0, 0, 10, 10, 20, 20, 30, 40, 60, 80, 90, 85, 70, 30, 20, 10, 10, 0, 0, 0, 0, 0, 0],
      hourlyWind: [8, 8, 9, 9, 10, 10, 11, 12, 13, 15, 16, 16, 15, 13, 11, 10, 9, 8, 8, 7, 7, 7, 8, 8],
      details: {
        uv: { value: 1, label: 'Low', desc: 'Low for the rest of the day.' },
        feels: { value: 51, desc: 'Wind is making it feel cooler.' },
        wind: { speed: 9, gusts: 18, deg: 200, dir: 'SSW' },
        precip: { value: '0″', desc: '.62″ expected today.' },
        humidity: { value: 82, dew: 50 },
        visibility: { value: '6 mi', desc: 'Lower visibility from rain later.' },
      },
    },
    events: [
      { title: 'Class', location: 'Anderson School', start: '09:00', end: '12:00', setting: 'indoor' },
      { title: 'Bus home', location: 'Westwood Blvd stop', start: '17:30', end: '18:15', setting: 'outdoor' },
      { title: 'Walk the dog', location: 'Neighborhood', start: '19:00', end: '19:30', setting: 'outdoor' },
    ],
  },
  {
    id: 'ambiguous',
    label: 'Ambiguous events',
    desc: 'Sunny, UV 6. Events with no indoor/outdoor info or no location, plus one in Cupertino',
    city: {
      name: 'Los Angeles', kind: 'clear', seed: 52,
      temp: 63, condition: 'Sunny', hi: 74, lo: 56, nowHour: 8, nowMinute: 20, wind: 4,
      sunriseH: 7, sunsetH: 17,
      hourlyTemps: [63, 65, 68, 70, 72, 73, 74, 74, 72, 69, 65, 62, 60, 59, 58, 58, 57, 57, 56, 56, 56, 57, 59, 61],
      details: {
        uv: { value: 6, label: 'High', desc: 'Use sun protection 10:00-15:00.' },
        feels: { value: 63, desc: 'Similar to the actual temperature.' },
        humidity: { value: 40, dew: 39 },
      },
    },
    events: [
      { title: 'Coffee with Sam', location: 'Sunset Blvd', start: '10:00', end: '11:00', setting: 'unknown' },
      { title: 'Campus tour', location: 'Apple Park Visitor Center', city: 'Cupertino', start: '12:00', end: '13:00', setting: 'outdoor' },
      { title: 'Study group', location: 'Library', start: '14:00', end: '16:00', setting: 'indoor' },
      { title: 'Soccer practice', location: '', start: '17:00', end: '18:30', setting: 'outdoor' },
      { title: 'Birthday party', location: 'Westwood', start: '20:00', end: '23:00', setting: 'unknown' },
    ],
  },
];
