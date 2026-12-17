import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';

export default function HomePage(): React.ReactElement {
  return (
    <main>
      <h1>{APP_DISPLAY_NAME}</h1>
      <p>{SYNTHETIC_DATA_NOTICE}</p>
    </main>
  );
}
