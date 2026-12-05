import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AvisosComponent } from './core/avisos/avisos.component';
import { VisorPdfComponent } from './core/pdf/visor-pdf.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, AvisosComponent, VisorPdfComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss'
})
export class AppComponent {
  title = 'frontEnd';
}
