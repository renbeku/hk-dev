package site.healk.patient;

import android.net.Uri;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

/** Открывает healk.site на весь экран. Метка source=android говорит сайту, что это приложение пациента (boot.js). */
public class MainActivity extends LauncherActivity {
    @Override
    protected Uri getLaunchingUrl() {
        Uri u = super.getLaunchingUrl();
        // Чужой адрес внутри приложения не открываем, что бы ни прислало другое приложение.
        if (!"https".equals(u.getScheme()) || !getString(R.string.host).equals(u.getAuthority())) u = Uri.parse(getString(R.string.start_url));
        return u.getQueryParameterNames().contains("source") ? u : u.buildUpon().appendQueryParameter("source", "android").build();
    }
}
