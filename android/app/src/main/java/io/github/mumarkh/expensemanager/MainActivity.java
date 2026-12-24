package io.github.mumarkh.expensemanager;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class); // in-app updates, see AppUpdaterPlugin
        registerPlugin(BackupFilePlugin.class); // Save backup, see BackupFilePlugin
        registerPlugin(AppLockPlugin.class); // App lock, see AppLockPlugin
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
