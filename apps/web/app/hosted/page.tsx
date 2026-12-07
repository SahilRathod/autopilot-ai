import HostedDesk from './HostedDesk';

export const dynamic='force-dynamic';

export default function HostedPage(){
  const config={
    apiKey:process.env.AP_AUTH_API_KEY??'',
    authDomain:process.env.AP_AUTH_DOMAIN??'',
    projectId:process.env.AP_FIREBASE_PROJECT??'',
    appId:process.env.AP_AUTH_APP_ID??'',
  };
  return <HostedDesk config={Object.values(config).every(Boolean)?config:null}/>;
}
