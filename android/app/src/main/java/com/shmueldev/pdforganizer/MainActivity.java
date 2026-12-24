package com.shmueldev.pdforganizer;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PdfFilesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
