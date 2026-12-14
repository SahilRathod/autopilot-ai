import { Component } from '@angular/core';
import { Routes } from '@angular/router';
import { AutopilotComponent } from './autopilot.component';
@Component({standalone:true,template:''})
class RouteMarker {}
export const routes: Routes = [{path:'',component:AutopilotComponent,children:[
  {path:'',pathMatch:'full', redirectTo:'dashboard'},
  ...['dashboard','youtube','studio','reports','scheduler','channels'].map(view=>({path:view,component:RouteMarker,title:'Autopilot AI · '+view.charAt(0).toUpperCase()+view.slice(1),data:{view}}))
]},{path:'**',redirectTo:''}];
